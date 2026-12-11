const db = require("../config/db");

// Get all devices belonging to a user
const getDevicesByUserId = async (userId) => {
    const [rows] = await db.execute(
        `SELECT
            id,
            user_id,
            device_name,
            browser,
            os,
            fingerprint,
            trust_score,
            status,
            last_used
         FROM devices
         WHERE user_id = ?
         ORDER BY last_used DESC`,
        [userId]
    );

    return rows;
};


// Get one device belonging to a user
const getDeviceById = async (deviceId, userId) => {
    const [rows] = await db.execute(
        `SELECT
            id,
            user_id,
            device_name,
            browser,
            os,
            fingerprint,
            trust_score,
            status,
            last_used
         FROM devices
         WHERE id = ? AND user_id = ?`,
        [deviceId, userId]
    );

    return rows[0];
};


// Register a new device
const createDevice = async (
    userId,
    deviceName,
    browser,
    os,
    fingerprint
) => {
    const [result] = await db.execute(
        `INSERT INTO devices
            (
                user_id,
                device_name,
                browser,
                os,
                fingerprint,
                trust_score,
                status,
                last_used
            )
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW())`,
        [
            userId,
            deviceName,
            browser,
            os,
            fingerprint,
            100,
            "Pending"
        ]
    );

    return result.insertId;
};


// Update device status
const updateDeviceStatus = async (
    deviceId,
    userId,
    status
) => {
    const [result] = await db.execute(
        `UPDATE devices
         SET status = ?
         WHERE id = ? AND user_id = ?`,
        [status, deviceId, userId]
    );

    return result;
};


// Delete a device
const deleteDevice = async (deviceId, userId) => {
    const [result] = await db.execute(
        `DELETE FROM devices
         WHERE id = ? AND user_id = ?`,
        [deviceId, userId]
    );

    return result;
};

// Find device using fingerprint
const findDeviceByFingerprint = async (
    userId,
    fingerprint
) => {

    const [rows] = await db.execute(
        `
        SELECT
            id,
            user_id,
            device_name,
            browser,
            os,
            fingerprint,
            trust_score,
            status,
            last_used
        FROM devices
        WHERE user_id = ?
        AND fingerprint = ?
        LIMIT 1
        `,
        [
            userId,
            fingerprint
        ]
    );

    return rows[0] || null;
};


// Calculate device trust score
const calculateTrustScore = ({
    fingerprintMatch,
    browserMatch,
    osMatch,
    recentlyUsed,
    accountActive
}) => {

    let score = 0;

    // Fingerprint match
    if (fingerprintMatch) {
        score += 50;
    }

    // Browser match
    if (browserMatch) {
        score += 20;
    }

    // Operating system match
    if (osMatch) {
        score += 15;
    }

    // Device was recently used
    if (recentlyUsed) {
        score += 5;
    }

    // User account is active
    if (accountActive) {
        score += 10;
    }

    // Maximum score = 100
    return Math.min(score, 100);
};


// Determine device status from trust score
const getTrustStatus = (score) => {

    if (score >= 80) {
        return "Trusted";
    }

    if (score >= 50) {
        return "Pending";
    }

    return "Blocked";
};


// Recognize device and calculate trust
const recognizeDevice = async (
    userId,
    deviceName,
    browser,
    os,
    fingerprint,
    accountActive = true
) => {

    // Get all user's devices
    const [devices] = await db.execute(
        `
        SELECT
            id,
            user_id,
            device_name,
            browser,
            os,
            fingerprint,
            trust_score,
            status,
            last_used
        FROM devices
        WHERE user_id = ?
        `,
        [userId]
    );


    // Look for exact fingerprint first, then fall back to matching (browser, os)
    // so minor browser updates or screen scaling don't create duplicate devices.
    let matchedDevice = devices.find(
        device =>
            device.fingerprint &&
            device.fingerprint === fingerprint
    );

    if (!matchedDevice && browser && os) {
        const normBrowser = browser.trim().toLowerCase();
        const normOS = os.trim().toLowerCase();
        const sameEnvDevices = devices
            .filter(
                device =>
                    (device.browser || "").trim().toLowerCase() === normBrowser &&
                    (device.os || "").trim().toLowerCase() === normOS
            )
            .sort((a, b) => {
                // Keep Blocked highest priority so a blocked environment cannot bypass restrictions
                const rank = { Blocked: 3, Trusted: 2, Pending: 1 };
                const diff = (rank[b.status] || 0) - (rank[a.status] || 0);
                if (diff !== 0) return diff;
                return new Date(b.last_used || 0) - new Date(a.last_used || 0);
            });

        matchedDevice = sameEnvDevices[0] || null;
    }


    // =====================================================
    // EXISTING DEVICE
    // =====================================================

    if (matchedDevice) {

        const browserMatch =
            (matchedDevice.browser || "").trim().toLowerCase() === (browser || "").trim().toLowerCase();

        const osMatch =
            (matchedDevice.os || "").trim().toLowerCase() === (os || "").trim().toLowerCase();

        const recentlyUsed =
            matchedDevice.last_used &&
            (
                Date.now() -
                new Date(matchedDevice.last_used).getTime()
            ) <=
            30 * 24 * 60 * 60 * 1000;


        const trustScore = calculateTrustScore({
            fingerprintMatch: true,
            browserMatch,
            osMatch,
            recentlyUsed,
            accountActive
        });


        // Do not automatically override manually blocked devices, and do NOT
        // auto-promote Pending devices to Trusted without admin approval.
        let status = matchedDevice.status;

        if (matchedDevice.status === "Trusted") {
            status = getTrustStatus(trustScore);
        }


        // Update device (including latest stable fingerprint)
        await db.execute(
            `
            UPDATE devices
            SET
                browser = ?,
                os = ?,
                fingerprint = ?,
                trust_score = ?,
                status = ?,
                last_used = NOW()
            WHERE id = ?
            AND user_id = ?
            `,
            [
                browser,
                os,
                fingerprint || matchedDevice.fingerprint,
                trustScore,
                status,
                matchedDevice.id,
                userId
            ]
        );


        return {
            recognized: true,
            isNew: false,
            deviceId: matchedDevice.id,
            trustScore,
            status
        };
    }


    // =====================================================
    // NEW DEVICE
    // =====================================================

    // Check whether browser and OS match another device
    const browserMatch =
        devices.some(
            device =>
                device.browser === browser
        );

    const osMatch =
        devices.some(
            device =>
                device.os === os
        );


    const trustScore = calculateTrustScore({
        fingerprintMatch: false,
        browserMatch,
        osMatch,
        recentlyUsed: false,
        accountActive
    });


    // New devices should normally be Pending
    let status = "Pending";

    if (!accountActive) {
        status = "Blocked";
    }


    // Insert new device
    const [result] = await db.execute(
        `
        INSERT INTO devices
        (
            user_id,
            device_name,
            browser,
            os,
            fingerprint,
            trust_score,
            status,
            last_used
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, NOW())
        `,
        [
            userId,
            deviceName,
            browser,
            os,
            fingerprint,
            trustScore,
            status
        ]
    );


    return {
        recognized: false,
        isNew: true,
        deviceId: result.insertId,
        trustScore,
        status
    };
};

// ============================================================
// Admin Methods
// ============================================================

// Get all devices (Admin)
const getAllDevices = async () => {
    const [rows] = await db.execute(
        `SELECT
            d.id,
            d.user_id,
            u.full_name,
            u.email,
            d.device_name,
            d.browser,
            d.os,
            d.fingerprint,
            d.trust_score,
            d.status,
            d.last_used
         FROM devices d
         LEFT JOIN users u ON d.user_id = u.id
         ORDER BY d.last_used DESC`
    );
    return rows;
};

// Update device status (Admin)
const updateDeviceStatusAdmin = async (deviceId, status) => {
    let sql = `UPDATE devices SET status = ? WHERE id = ?`;
    let params = [status, deviceId];

    if (status === "Trusted") {
        // Admin explicitly verified and approved the device; restore trust_score to 100
        // so continuous authentication immediately allows access without re-triggering MFA.
        sql = `UPDATE devices SET status = ?, trust_score = 100 WHERE id = ?`;
    } else if (status === "Blocked") {
        sql = `UPDATE devices SET status = ?, trust_score = 0 WHERE id = ?`;
    } else if (status === "Pending") {
        sql = `UPDATE devices SET status = ?, trust_score = LEAST(trust_score, 75) WHERE id = ?`;
    }

    const [result] = await db.execute(sql, params);
    return result;
};

// Delete a device (Admin)
const deleteDeviceAdmin = async (deviceId) => {
    const [result] = await db.execute(
        `DELETE FROM devices
         WHERE id = ?`,
        [deviceId]
    );
    return result;
};

module.exports = {
    getDevicesByUserId,
    getDeviceById,
    createDevice,
    updateDeviceStatus,
    deleteDevice,

    findDeviceByFingerprint,
    calculateTrustScore,
    getTrustStatus,
    recognizeDevice,
    
    getAllDevices,
    updateDeviceStatusAdmin,
    deleteDeviceAdmin
};