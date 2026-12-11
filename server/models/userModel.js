const db = require("../config/db");

// ============================================================
// Find user by email
// ============================================================
const findUserByEmail = async (email) => {
    const cleanEmail = email ? email.trim().toLowerCase() : "";
    const sql = "SELECT * FROM users WHERE LOWER(TRIM(email)) = ?";

    console.log("🔍 Searching user by email:", cleanEmail);

    const [rows] = await db.query(sql, [cleanEmail]);

    console.log("✅ User query completed. Found:", rows.length);

    return rows;
};


// ============================================================
// Create new user
// ============================================================
const createUser = async (user) => {
    const sql = `
        INSERT INTO users
        (full_name, email, password, role_id)
        VALUES (?, ?, ?, ?)
    `;

    const cleanFullName = user.full_name ? user.full_name.trim() : "";
    const cleanEmail = user.email ? user.email.trim().toLowerCase() : "";

    const [result] = await db.query(
        sql,
        [
            cleanFullName,
            cleanEmail,
            user.password,
            user.role_id
        ]
    );

    return result;
};


// ============================================================
// Find user by ID including role name
// ============================================================
const findUserById = async (id) => {
    const sql = `
        SELECT 
            u.id,
            u.full_name,
            u.email,
            u.role_id,
            u.account_status,
            u.created_at,
            r.role_name
        FROM users u
        JOIN roles r ON u.role_id = r.id
        WHERE u.id = ?
    `;

    const [rows] = await db.query(sql, [id]);

    return rows;
};


// ============================================================
// Find user by email excluding current user ID
// ============================================================
const findUserByEmailExcludingId = async (email, userId) => {
    const cleanEmail = email ? email.trim().toLowerCase() : "";
    const sql = `
        SELECT *
        FROM users
        WHERE LOWER(TRIM(email)) = ?
        AND id != ?
    `;

    const [rows] = await db.query(
        sql,
        [cleanEmail, userId]
    );

    return rows;
};


// ============================================================
// Update user profile
// ============================================================
const updateUserProfile = async (id, fullName, email) => {
    const cleanFullName = fullName ? fullName.trim() : "";
    const cleanEmail = email ? email.trim().toLowerCase() : "";
    const sql = `
        UPDATE users
        SET full_name = ?, email = ?
        WHERE id = ?
    `;

    const [result] = await db.query(
        sql,
        [cleanFullName, cleanEmail, id]
    );

    return result;
};


// ============================================================
// Get password by user ID
// ============================================================
const getUserPassword = async (id) => {
    const sql = `
        SELECT password
        FROM users
        WHERE id = ?
    `;

    const [rows] = await db.query(sql, [id]);

    return rows;
};


// ============================================================
// Update user password
// ============================================================
const updateUserPassword = async (id, hashedPassword) => {
    const sql = `
        UPDATE users
        SET password = ?
        WHERE id = ?
    `;

    const [result] = await db.query(
        sql,
        [hashedPassword, id]
    );

    return result;
};


// ============================================================
// Get Employee Dashboard Data
// ============================================================
const getEmployeeDashboardData = async (userId) => {

    // --------------------------------------------------------
    // Get user information
    // --------------------------------------------------------
    const userResults = await findUserById(userId);

    if (!userResults || userResults.length === 0) {
        throw new Error("User not found");
    }

    const user = userResults[0];


    // --------------------------------------------------------
    // Get trusted device count
    // --------------------------------------------------------
    const [devResults] = await db.query(
        `
        SELECT COUNT(*) AS trusted_devices
        FROM devices
        WHERE user_id = ?
        `,
        [userId]
    );

    const trustedDevices =
        devResults.length > 0
            ? devResults[0].trusted_devices
            : 0;


    // --------------------------------------------------------
    // Get latest login information
    //
    // login_history table columns:
    // id
    // user_id
    // device_name
    // browser
    // location
    // login_time
    // status
    // --------------------------------------------------------
    const [logResults] = await db.query(
        `
        SELECT
            login_time,
            device_name,
            browser,
            location,
            status
        FROM login_history
        WHERE user_id = ?
        ORDER BY id DESC
        LIMIT 5
        `,
        [userId]
    );


    // --------------------------------------------------------
    // If no login history exists, use fallback information
    // --------------------------------------------------------
    const lastLogin =
        logResults.length > 0
            ? logResults[0]
            : {
                login_time: new Date(),
                device_name: "Current Device",
                browser: "Current Browser",
                location: "Unknown",
                status: "Success"
            };

    const recentActivity = logResults;


    // --------------------------------------------------------
    // Get latest security notifications
    // --------------------------------------------------------
    const [notifResults] = await db.query(
        `
        SELECT log_id as id, action, module, description, created_at
        FROM audit_logs
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 3
        `,
        [userId]
    );

    // --------------------------------------------------------
    // Get average trust score
    // --------------------------------------------------------
    const [scoreResults] = await db.query(
        `SELECT ROUND(AVG(trust_score)) as avg_score FROM devices WHERE user_id = ?`,
        [userId]
    );
    const trustScore = scoreResults.length > 0 && scoreResults[0].avg_score !== null ? Number(scoreResults[0].avg_score) : 100;

    // --------------------------------------------------------
    // Get latest active session
    // --------------------------------------------------------
    const [activeSessRows] = await db.query(
        `SELECT session_id, login_time, status
         FROM user_sessions
         WHERE user_id = ? AND status = 'Active'
         ORDER BY session_id DESC
         LIMIT 1`,
        [userId]
    );

    const activeSess = activeSessRows.length > 0 ? activeSessRows[0] : null;

    // --------------------------------------------------------
    // Return dashboard data
    // --------------------------------------------------------
    return {
        user,
        trustedDevices,
        lastLogin,
        recentActivity,
        recentNotifications: notifResults,
        trustScore,

        currentSession: {
            status: activeSess ? activeSess.status : "Active",
            ipAddress: "127.0.0.1",
            startedAt: activeSess ? activeSess.login_time : new Date()
        },

        accountStatus: user.account_status || "Active"
    };
};


// ============================================================
// Get Admin Dashboard Data
// ============================================================
const getAdminDashboardData = async () => {

    // --------------------------------------------------------
    // Total users
    // --------------------------------------------------------
    const [totalUsersResult] = await db.query(
        `
        SELECT COUNT(*) AS count
        FROM users
        `
    );


    // --------------------------------------------------------
    // Active users
    // --------------------------------------------------------
    const [activeUsersResult] = await db.query(
        `
        SELECT COUNT(*) AS count
        FROM users
        WHERE LOWER(account_status) = 'active'
        `
    );


    // --------------------------------------------------------
    // Blocked / inactive users
    // --------------------------------------------------------
    const [blockedUsersResult] = await db.query(
        `
        SELECT COUNT(*) AS count
        FROM users
        WHERE LOWER(account_status) != 'active'
        `
    );


    // --------------------------------------------------------
    // Recent registered users
    // --------------------------------------------------------
    const recentUsersSql = `
        SELECT
            u.id,
            u.full_name,
            u.email,
            u.account_status,
            u.created_at,
            r.role_name
        FROM users u
        JOIN roles r ON u.role_id = r.id
        ORDER BY u.id DESC
        LIMIT 5
    `;


    // --------------------------------------------------------
    // Latest login activity
    //
    // Uses the ACTUAL login_history table columns.
    // --------------------------------------------------------
    const latestLoginActivitySql = `
        SELECT
            lh.id,
            u.full_name,
            u.email,
            lh.login_time,
            lh.device_name,
            lh.browser,
            lh.location,
            lh.status
        FROM login_history lh
        LEFT JOIN users u
            ON lh.user_id = u.id
        ORDER BY lh.id DESC
        LIMIT 5
    `;


    // --------------------------------------------------------
    // Execute recent users query
    // --------------------------------------------------------
    const [recentUsers] = await db.query(
        recentUsersSql
    );


    // --------------------------------------------------------
    // Execute latest login activity query
    // --------------------------------------------------------
    const [latestLoginActivity] = await db.query(
        latestLoginActivitySql
    );

    // --------------------------------------------------------
    // Devices metrics
    // --------------------------------------------------------
    const [totalDevicesResult] = await db.query(
        `SELECT COUNT(*) AS count FROM devices`
    );

    const [trustedDevicesResult] = await db.query(
        `SELECT COUNT(*) AS count FROM devices WHERE status = 'Trusted'`
    );

    const [untrustedDevicesResult] = await db.query(
        `SELECT COUNT(*) AS count FROM devices WHERE status != 'Trusted'`
    );

    // --------------------------------------------------------
    // Login metrics
    // --------------------------------------------------------
    const [failedLoginsResult] = await db.query(
        `SELECT COUNT(*) AS count FROM login_history WHERE status != 'Success'`
    );

    // Query real active sessions from user_sessions table
    const [activeSessionsResult] = await db.query(
        `SELECT COUNT(*) AS count FROM user_sessions WHERE status = 'Active'`
    );
    const activeSessions = activeSessionsResult[0]?.count || 0;

    // --------------------------------------------------------
    // Login trends (past 7 days and past 30 days)
    // --------------------------------------------------------
    const loginTrends7 = await getLoginTrends(7);
    const loginTrends30 = await getLoginTrends(30);

    // --------------------------------------------------------
    // Risk distribution metrics
    // --------------------------------------------------------
    const [riskDistResult] = await db.query(`
        SELECT 
            SUM(CASE WHEN status = 'Trusted' THEN 1 ELSE 0 END) AS lowRisk,
            SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS mediumRisk,
            SUM(CASE WHEN status = 'Blocked' THEN 1 ELSE 0 END) AS highRisk,
            COUNT(*) AS totalDevices
        FROM devices
    `);
    const rDist = riskDistResult[0] || {};
    const lowRiskCount = parseInt(rDist.lowRisk || 0, 10);
    const mediumRiskCount = parseInt(rDist.mediumRisk || 0, 10);
    const highRiskCount = parseInt(rDist.highRisk || 0, 10);
    const totalRiskDevices = parseInt(rDist.totalDevices || 0, 10);

    // --------------------------------------------------------
    // Return admin dashboard data
    // --------------------------------------------------------
    return {
        totalUsers: totalUsersResult[0].count,
        activeUsers: activeUsersResult[0].count,
        blockedUsers: blockedUsersResult[0].count,
        
        totalDevices: totalDevicesResult[0].count,
        trustedDevices: trustedDevicesResult[0].count,
        untrustedDevices: untrustedDevicesResult[0].count,
        
        failedLogins: failedLoginsResult[0].count,
        activeSessions,

        recentRegistrations: recentUsers,

        latestLoginActivity,

        loginTrends: {
            past7Days: loginTrends7,
            past30Days: loginTrends30
        },

        riskDistribution: {
            lowRisk: lowRiskCount,
            mediumRisk: mediumRiskCount,
            highRisk: highRiskCount,
            total: totalRiskDevices,
            coverage: totalRiskDevices > 0 ? 100 : 0
        }
    };
};

// ============================================================
// Get Login Trends (Admin)
// ============================================================
const getLoginTrends = async (days = 30) => {
    const [rows] = await db.query(
        `SELECT 
            DATE_FORMAT(login_time, '%Y-%m-%d') as log_date,
            SUM(CASE WHEN status = 'Success' THEN 1 ELSE 0 END) as successful,
            SUM(CASE WHEN status != 'Success' THEN 1 ELSE 0 END) as failed,
            COUNT(*) as total
        FROM login_history
        WHERE login_time >= DATE_SUB(NOW(), INTERVAL ? DAY)
        GROUP BY DATE_FORMAT(login_time, '%Y-%m-%d')
        ORDER BY log_date ASC`,
        [days]
    );

    const dateMap = {};
    rows.forEach(r => {
        dateMap[r.log_date] = {
            date: r.log_date,
            successful: parseInt(r.successful || 0, 10),
            failed: parseInt(r.failed || 0, 10),
            total: parseInt(r.total || 0, 10)
        };
    });

    const result = [];
    const now = new Date();
    for (let i = days - 1; i >= 0; i--) {
        const d = new Date(now);
        d.setDate(d.getDate() - i);
        const yyyy = d.getFullYear();
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const dd = String(d.getDate()).padStart(2, '0');
        const dateStr = `${yyyy}-${mm}-${dd}`;
        
        if (dateMap[dateStr]) {
            result.push(dateMap[dateStr]);
        } else {
            result.push({
                date: dateStr,
                successful: 0,
                failed: 0,
                total: 0
            });
        }
    }

    return result;
};


// ============================================================
// Get all users (Admin)
// ============================================================
const getAllUsers = async () => {
    const sql = `
        SELECT 
            u.id,
            u.full_name,
            u.email,
            u.role_id,
            u.account_status,
            u.created_at,
            r.role_name
        FROM users u
        JOIN roles r ON u.role_id = r.id
        ORDER BY u.id DESC
    `;
    const [rows] = await db.query(sql);
    return rows;
};

// ============================================================
// Update user status (Admin)
// ============================================================
const updateUserStatus = async (userId, status) => {
    const sql = `
        UPDATE users
        SET account_status = ?
        WHERE id = ?
    `;
    const [result] = await db.query(sql, [status, userId]);
    return result;
};

// ============================================================
// Update user details (Admin)
// ============================================================
const updateUserAdmin = async (userId, user) => {
    const cleanFullName = user.full_name ? user.full_name.trim() : "";
    const cleanEmail = user.email ? user.email.trim().toLowerCase() : "";
    
    let sql = `
        UPDATE users
        SET full_name = ?, email = ?, role_id = ?, account_status = ?
    `;
    const params = [cleanFullName, cleanEmail, user.role_id, user.account_status];
    
    if (user.password) {
        sql += `, password = ?`;
        params.push(user.password);
    }
    
    sql += ` WHERE id = ?`;
    params.push(userId);
    
    const [result] = await db.query(sql, params);
    return result;
};

// ============================================================
// Delete user (Admin)
// ============================================================
const deleteUser = async (userId) => {
    const sql = `
        DELETE FROM users
        WHERE id = ?
    `;
    const [result] = await db.query(sql, [userId]);
    return result;
};

// ============================================================
// Log login attempt
// ============================================================
const logLoginAttempt = async (userId, deviceName, browser, status, location = 'Unknown') => {
    const sql = `
        INSERT INTO login_history (user_id, device_name, browser, location, login_time, status)
        VALUES (?, ?, ?, ?, NOW(), ?)
    `;
    const [result] = await db.query(sql, [userId || null, deviceName || 'Unknown Device', browser || 'Unknown Browser', location || 'Unknown', status]);
    
    // Log failed attempts to audit_logs for user security notifications
    if (userId && (status === 'Failed' || status === 'Blocked')) {
        const action = status === 'Blocked' ? 'Blocked Login Attempt' : 'Failed Login Attempt';
        const description = `A login attempt failed on ${deviceName || 'Unknown Device'} from ${location || 'Unknown'}.`;
        const auditSql = `
            INSERT INTO audit_logs (user_id, action, module, description, ip_address, created_at)
            VALUES (?, ?, ?, ?, 'System', NOW())
        `;
        try {
            await db.query(auditSql, [userId, action, 'Authentication', description]);
        } catch (err) {
            console.error("Failed to insert audit log for failed login", err);
        }
    }

    return result;
};

// ============================================================
// Get all login history for a user
// ============================================================
const getLoginHistory = async (userId) => {
    const sql = `
        SELECT
            id,
            login_time,
            device_name,
            browser,
            location,
            status
        FROM login_history
        WHERE user_id = ?
        ORDER BY id DESC
    `;
    const [rows] = await db.query(sql, [userId]);
    return rows;
};

// ============================================================
// Get Security Notifications from Audit Logs
// ============================================================
const getNotifications = async (userId) => {
    const sql = `
        SELECT
            log_id as id,
            action,
            module,
            description,
            created_at
        FROM audit_logs
        WHERE user_id = ?
        ORDER BY created_at DESC
        LIMIT 50
    `;
    const [rows] = await db.query(sql, [userId]);
    return rows;
};

// ============================================================
// Export all functions
// ============================================================
module.exports = {
    findUserByEmail,
    createUser,
    findUserById,
    findUserByEmailExcludingId,
    updateUserProfile,
    getUserPassword,
    updateUserPassword,
    getEmployeeDashboardData,
    getAdminDashboardData,
    getAllUsers,
    updateUserStatus,
    updateUserAdmin,
    deleteUser,
    logLoginAttempt,
    getLoginHistory,
    getNotifications,
    getLoginTrends
};