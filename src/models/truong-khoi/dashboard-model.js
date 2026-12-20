const pool = require('../../../config/database');
const LogModel = require('../admin/logs-model');

const DashboardModel = {
    async getSacramentBlocks(idGlv, yearId) {
        const { rows } = await pool.query(`
            SELECT k.id_khoi, k.ten_khoi, k.is_bi_tich,
                   COUNT(DISTINCT pl.id_tn)::int AS student_count
            FROM PHAN_CONG_TRUONG_KHOI tk
            JOIN KHOI k ON k.id_khoi = tk.id_khoi
            LEFT JOIN LOP_HOC l ON l.id_khoi = k.id_khoi
                AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
            LEFT JOIN PHAN_LOP pl ON pl.id_lop = l.id_lop
                AND pl.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
            WHERE tk.id_glv = $1
              AND tk.id_cau_hinh_nam_hoc = $2
            GROUP BY k.id_khoi, k.ten_khoi, k.is_bi_tich, k.stt
            ORDER BY k.stt, k.ten_khoi
        `, [idGlv, yearId]);
        return rows;
    },

    async createSacramentBulk(idGlv, yearId, blockId, sacramentType, receivedDate, studentIds, auditLog = null) {
        const validTypes = ['Rửa tội', 'Xưng tội & Rước lễ', 'Thêm sức'];
        if (!validTypes.includes(sacramentType) || !/^\d{4}-\d{2}-\d{2}$/.test(receivedDate || '')) {
            throw new Error('Thông tin bí tích không hợp lệ.');
        }
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const { rows } = await client.query(`
            INSERT INTO BI_TICH (loai_bi_tich, ngay_lanh_nhan, id_tn)
            SELECT $4::enum_bi_tich, $5::date, pl.id_tn
            FROM PHAN_LOP pl
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
                AND l.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
            JOIN PHAN_CONG_TRUONG_KHOI tk ON tk.id_khoi = l.id_khoi
                AND tk.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
            JOIN KHOI k ON k.id_khoi = tk.id_khoi
            WHERE tk.id_glv = $1
              AND pl.id_cau_hinh_nam_hoc = $2
              AND k.id_khoi = $3
              AND k.is_bi_tich = TRUE
              AND ($6::int[] IS NULL OR pl.id_tn = ANY($6::int[]))
            ON CONFLICT (id_tn, loai_bi_tich) DO NOTHING
            RETURNING id_bi_tich
            `, [idGlv, yearId, blockId, sacramentType, receivedDate, studentIds === undefined ? null : studentIds]);
            if (auditLog) {
                const action = typeof auditLog.action === 'function'
                    ? auditLog.action(rows.length)
                    : auditLog.action;
                await LogModel.insertLog(client, auditLog.id_tk, action, auditLog.status);
            }
            await client.query('COMMIT');
            return rows.length;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async getSacramentStudents(idGlv, yearId, blockId) {
        const { rows } = await pool.query(`
            SELECT DISTINCT tn.id_tn, tn.mstn,
                   CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ho_ten
            FROM PHAN_CONG_TRUONG_KHOI tk
            JOIN KHOI k ON k.id_khoi = tk.id_khoi AND k.is_bi_tich = TRUE
            JOIN LOP_HOC l ON l.id_khoi = k.id_khoi AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
            JOIN PHAN_LOP pl ON pl.id_lop = l.id_lop AND pl.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            WHERE tk.id_glv = $1 AND tk.id_cau_hinh_nam_hoc = $2 AND k.id_khoi = $3
            ORDER BY ho_ten, tn.id_tn
        `, [idGlv, yearId, blockId]);
        return rows;
    },

    async getStats(idGlv, yearId) {
        const { rows } = await pool.query(`
            WITH assigned_block AS (
                SELECT id_khoi FROM PHAN_CONG_TRUONG_KHOI
                WHERE id_glv = $1 AND id_cau_hinh_nam_hoc = $2
            ), block_classes AS (
                SELECT l.id_lop FROM LOP_HOC l
                JOIN assigned_block b ON b.id_khoi = l.id_khoi
                WHERE l.id_cau_hinh_nam_hoc = $2
            ), block_children AS (
                SELECT DISTINCT tn.id_tn, tn.gioi_tinh
                FROM PHAN_LOP pl
                JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
                JOIN block_classes bc ON bc.id_lop = pl.id_lop
                WHERE pl.id_cau_hinh_nam_hoc = $2
            )
            SELECT
                (SELECT COUNT(*) FROM block_children)::int AS total_thieu_nhi,
                (SELECT COUNT(*) FROM block_children WHERE gioi_tinh = 'Nam')::int AS total_nam,
                (SELECT COUNT(*) FROM block_children WHERE gioi_tinh = 'Nữ')::int AS total_nu,
                (SELECT COUNT(DISTINCT pc.id_glv)
                 FROM PHAN_CONG_GLV pc
                 JOIN block_classes bc ON bc.id_lop = pc.id_lop
                 JOIN GLV g ON g.id_glv = pc.id_glv
                 WHERE pc.id_cau_hinh_nam_hoc = $2
                   AND g.trang_thai = 'Đang hoạt động')::int AS total_glv
        `, [idGlv, yearId]);
        return rows[0] || { total_thieu_nhi: 0, total_nam: 0, total_nu: 0, total_glv: 0 };
    },

    async getDetails(idGlv, yearId) {
        const blockClasses = `
            SELECT l.id_lop, l.ten_lop, k.ten_khoi, k.stt
            FROM LOP_HOC l JOIN KHOI k ON k.id_khoi = l.id_khoi
            WHERE l.id_cau_hinh_nam_hoc = $2
              AND EXISTS (
                  SELECT 1 FROM PHAN_CONG_TRUONG_KHOI tk
                  WHERE tk.id_glv = $1 AND tk.id_khoi = l.id_khoi
                    AND tk.id_cau_hinh_nam_hoc = $2
              )`;
        const [classResult, statusResult, glvResult, attendanceHistoryResult] = await Promise.all([
            pool.query(`SELECT classes.id_lop, classes.ten_lop, COUNT(pl.id_tn)::int AS student_count, COUNT(pl.id_tn) FILTER (WHERE tn.gioi_tinh = 'Nam')::int AS male_count, COUNT(pl.id_tn) FILTER (WHERE tn.gioi_tinh = 'Nữ')::int AS female_count FROM (${blockClasses}) classes LEFT JOIN PHAN_LOP pl ON pl.id_lop = classes.id_lop AND pl.id_cau_hinh_nam_hoc = $2 LEFT JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn GROUP BY classes.id_lop, classes.ten_lop, classes.stt ORDER BY classes.stt, classes.ten_lop`, [idGlv, yearId]),
            pool.query(`WITH status_counts AS (SELECT pl.trang_thai::text AS trang_thai, COUNT(DISTINCT pl.id_tn)::int AS student_count FROM PHAN_LOP pl JOIN LOP_HOC l ON l.id_lop = pl.id_lop WHERE pl.id_cau_hinh_nam_hoc = $2 AND EXISTS (SELECT 1 FROM PHAN_CONG_TRUONG_KHOI tk WHERE tk.id_glv = $1 AND tk.id_khoi = l.id_khoi AND tk.id_cau_hinh_nam_hoc = $2) GROUP BY pl.trang_thai), status_names AS (SELECT trang_thai FROM status_counts UNION SELECT 'Nghỉ học') SELECT status_names.trang_thai, COALESCE(status_counts.student_count, 0)::int AS student_count FROM status_names LEFT JOIN status_counts USING (trang_thai) ORDER BY CASE status_names.trang_thai WHEN 'Đang học' THEN 1 WHEN 'Chuyển xứ' THEN 2 WHEN 'Nghỉ học' THEN 3 ELSE 4 END, status_names.trang_thai`, [idGlv, yearId]),
            pool.query(`SELECT classes.id_lop, classes.ten_lop, classes.ten_khoi, COUNT(DISTINCT pc.id_glv)::int AS glv_count FROM (${blockClasses}) classes LEFT JOIN PHAN_CONG_GLV pc ON pc.id_lop = classes.id_lop AND pc.id_cau_hinh_nam_hoc = $2 GROUP BY classes.id_lop, classes.ten_lop, classes.ten_khoi, classes.stt HAVING COUNT(DISTINCT pc.id_glv) = 0 ORDER BY classes.stt, classes.ten_lop`, [idGlv, yearId]),
            pool.query(`
                WITH assigned_classes AS (
                    SELECT l.id_lop
                    FROM LOP_HOC l
                    JOIN PHAN_CONG_TRUONG_KHOI tk
                        ON tk.id_khoi = l.id_khoi
                        AND tk.id_cau_hinh_nam_hoc = l.id_cau_hinh_nam_hoc
                    WHERE tk.id_glv = $1
                      AND tk.id_cau_hinh_nam_hoc = $2
                ), active_students AS (
                    SELECT DISTINCT pl.id_tn, pl.id_lop
                    FROM assigned_classes classes
                    JOIN PHAN_LOP pl
                        ON pl.id_lop = classes.id_lop
                        AND pl.id_cau_hinh_nam_hoc = $2
                        AND pl.trang_thai = 'Đang học'
                ), recent_sessions AS (
                    SELECT dd.ngay_diem_danh, dd.loai_buoi
                    FROM active_students students
                    JOIN DIEM_DANH dd
                        ON dd.id_tn = students.id_tn
                        AND dd.id_lop = students.id_lop
                    WHERE dd.ngay_diem_danh <= CURRENT_DATE
                    GROUP BY dd.ngay_diem_danh, dd.loai_buoi
                    ORDER BY dd.ngay_diem_danh DESC, dd.loai_buoi
                    LIMIT 5
                )
                SELECT TO_CHAR(sessions.ngay_diem_danh, 'DD/MM/YYYY') AS ngay_diem_danh,
                       sessions.loai_buoi,
                       COUNT(*) FILTER (
                           WHERE dd.trang_thai IN ('Có mặt', 'Đi sớm', 'Đi trễ')
                       )::int AS present_count,
                       COUNT(*) FILTER (
                           WHERE dd.trang_thai IN ('Vắng phép', 'Vắng không phép')
                       )::int AS absent_count,
                       COUNT(*) FILTER (WHERE dd.id_diem_danh IS NULL)::int AS unmarked_count,
                       COUNT(*)::int AS total_count
                FROM recent_sessions sessions
                CROSS JOIN active_students students
                LEFT JOIN DIEM_DANH dd
                    ON dd.id_tn = students.id_tn
                    AND dd.id_lop = students.id_lop
                    AND dd.ngay_diem_danh = sessions.ngay_diem_danh
                    AND dd.loai_buoi = sessions.loai_buoi
                GROUP BY sessions.ngay_diem_danh, sessions.loai_buoi
                ORDER BY sessions.ngay_diem_danh DESC, sessions.loai_buoi
            `, [idGlv, yearId])
        ]);
        return {
            classStats: classResult.rows,
            statusStats: statusResult.rows,
            classesWithoutGlv: glvResult.rows,
            attendanceHistory: attendanceHistoryResult.rows
        };
    }
};

module.exports = DashboardModel;
