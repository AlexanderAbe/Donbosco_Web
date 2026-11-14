const pool = require('../../../config/database');

const HocPhiModel = {
    async getClassTuition(idGlv, yearId) {
        const { rows } = await pool.query(`
            WITH assigned_classes AS (
                SELECT DISTINCT
                    l.id_lop,
                    l.ten_lop,
                    k.ten_khoi,
                    CONCAT_WS(' ', g.ten_thanh, g.ho_va_ten_lot, g.ten) AS ten_glv,
                    nk.nien_khoa,
                    nk.muc_hoc_phi
                FROM PHAN_CONG_GLV pc
                JOIN LOP_HOC l ON l.id_lop = pc.id_lop
                JOIN KHOI k ON k.id_khoi = l.id_khoi
                JOIN GLV g ON g.id_glv = pc.id_glv
                JOIN CAU_HINH_NAM_HOC nk
                    ON nk.id_cau_hinh_nam_hoc = pc.id_cau_hinh_nam_hoc
                WHERE pc.id_glv = $1
                  AND pc.id_cau_hinh_nam_hoc = $2
            )
            SELECT
                ac.id_lop,
                ac.ten_lop,
                ac.ten_khoi,
                ac.ten_glv,
                ac.nien_khoa,
                ac.muc_hoc_phi,
                pl.id_tn,
                tn.mstn,
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ten_thieu_nhi,
                hp.id_hoc_phi,
                hp.so_tien_phai_dong,
                hp.so_tien_mien_giam,
                hp.so_tien_can_dong,
                hp.tong_da_thu,
                hp.so_tien_con_thieu,
                hp.trang_thai AS trang_thai_hoc_phi
            FROM assigned_classes ac
            LEFT JOIN PHAN_LOP pl
                ON pl.id_lop = ac.id_lop
               AND pl.id_cau_hinh_nam_hoc = $2
               AND pl.trang_thai = 'Đang học'
            LEFT JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            LEFT JOIN v_hoc_phi_tong_hop hp
                ON hp.id_tn = pl.id_tn
               AND hp.id_cau_hinh_nam_hoc = $2
            ORDER BY ac.ten_khoi, ac.ten_lop, tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
        `, [idGlv, yearId]);

        const classesById = new Map();
        for (const row of rows) {
            let classItem = classesById.get(row.id_lop);
            if (!classItem) {
                classItem = {
                    id_lop: row.id_lop,
                    ten_lop: row.ten_lop,
                    ten_khoi: row.ten_khoi,
                    ten_glv: row.ten_glv,
                    nien_khoa: row.nien_khoa,
                    muc_hoc_phi: row.muc_hoc_phi,
                    students: [],
                    summary: {
                        completedCount: 0,
                        studentCount: 0,
                        uninitializedCount: 0,
                        totalDue: 0,
                        totalPaid: 0,
                        totalRemaining: 0
                    }
                };
                classesById.set(row.id_lop, classItem);
            }

            if (row.id_tn === null) continue;

            const hasFee = row.id_hoc_phi !== null;
            const student = {
                id_tn: row.id_tn,
                mstn: row.mstn,
                ten_thieu_nhi: row.ten_thieu_nhi,
                hasFee,
                so_tien_phai_dong: row.so_tien_phai_dong,
                so_tien_mien_giam: row.so_tien_mien_giam,
                so_tien_can_dong: row.so_tien_can_dong,
                tong_da_thu: row.tong_da_thu,
                so_tien_con_thieu: row.so_tien_con_thieu,
                trang_thai_hoc_phi: row.trang_thai_hoc_phi || 'Chưa khởi tạo'
            };
            classItem.students.push(student);
            classItem.summary.studentCount += 1;

            if (!hasFee) {
                classItem.summary.uninitializedCount += 1;
            }

            const amountToCollect = hasFee
                ? Number(row.so_tien_can_dong) || 0
                : Number(row.muc_hoc_phi) || 0;
            classItem.summary.totalDue += amountToCollect;
            classItem.summary.totalRemaining += hasFee
                ? Number(row.so_tien_con_thieu) || 0
                : amountToCollect;

            if (hasFee && Number(row.so_tien_con_thieu) <= 0) {
                classItem.summary.completedCount += 1;
            }

            if (hasFee) {
                classItem.summary.totalPaid += Number(row.tong_da_thu) || 0;
            }
        }

        return [...classesById.values()];
    },

    async getStudentDetails(idGlv, yearId, idTn) {
        const { rows } = await pool.query(`
            SELECT
                pl.id_lop,
                tn.id_tn,
                tn.mstn,
                tn.ten_thanh,
                tn.ho_va_ten_lot,
                tn.ten,
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ten_thieu_nhi,
                nk.muc_hoc_phi,
                hp.id_hoc_phi,
                hp.so_tien_phai_dong,
                hp.so_tien_mien_giam,
                hp.so_tien_phai_dong - hp.so_tien_mien_giam AS so_tien_can_dong,
                paid.tong_da_thu,
                GREATEST(
                    hp.so_tien_phai_dong - hp.so_tien_mien_giam
                    - paid.tong_da_thu,
                    0
                )::NUMERIC(12, 2) AS so_tien_con_thieu,
                CASE
                    WHEN hp.id_hoc_phi IS NULL THEN 'Chưa khởi tạo'
                    WHEN hp.so_tien_phai_dong = 0 THEN 'Không phải đóng'
                    WHEN hp.so_tien_mien_giam = hp.so_tien_phai_dong THEN 'Được miễn'
                    WHEN paid.tong_da_thu = 0 THEN 'Chưa đóng'
                    WHEN paid.tong_da_thu < hp.so_tien_phai_dong - hp.so_tien_mien_giam
                        THEN 'Đóng một phần'
                    ELSE 'Đã đóng'
                END AS trang_thai_hoc_phi
            FROM PHAN_LOP pl
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            JOIN PHAN_CONG_GLV pc
                ON pc.id_lop = pl.id_lop
               AND pc.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
               AND pc.id_glv = $1
            JOIN CAU_HINH_NAM_HOC nk
                ON nk.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
            LEFT JOIN HOC_PHI hp
                ON hp.id_tn = pl.id_tn
               AND hp.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
            LEFT JOIN LATERAL (
                SELECT COALESCE(SUM(thp.so_tien), 0)::NUMERIC(12, 2) AS tong_da_thu
                FROM THU_HOC_PHI thp
                WHERE thp.id_hoc_phi = hp.id_hoc_phi
                  AND thp.huy_luc IS NULL
            ) paid ON TRUE
            WHERE pl.id_cau_hinh_nam_hoc = $2
              AND pl.id_tn = $3
              AND pl.trang_thai = 'Đang học'
            LIMIT 1
        `, [idGlv, yearId, idTn]);

        return rows[0] || null;
    },

    async getStudentHistory(idGlv, yearId, idTn) {
        const student = await this.getStudentDetails(idGlv, yearId, idTn);
        if (!student) return null;

        const history = student.id_hoc_phi
            ? await pool.query(`
                SELECT
                    thp.id_lan_thu,
                    thp.so_tien,
                    TO_CHAR(
                        thp.ngay_thu AT TIME ZONE 'Asia/Ho_Chi_Minh',
                        'DD/MM/YYYY HH24:MI'
                    ) AS ngay_thu,
                    thp.hinh_thuc,
                    thp.ghi_chu,
                    thp.huy_luc IS NOT NULL AS da_huy,
                    thp.ly_do_huy,
                    CONCAT_WS(' ', glv.ten_thanh, glv.ho_va_ten_lot, glv.ten) AS nguoi_thu
                FROM THU_HOC_PHI thp
                LEFT JOIN TAI_KHOAN tk ON tk.id_tk = thp.thu_boi
                LEFT JOIN GLV glv ON glv.id_glv = tk.id_glv
                WHERE thp.id_hoc_phi = $1
                ORDER BY thp.ngay_thu DESC, thp.id_lan_thu DESC
            `, [student.id_hoc_phi])
            : { rows: [] };

        return { student, history: history.rows };
    },

    async recordPayment({ idGlv, idTk, yearId, idTn, amount, method, note }) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const { rows } = await client.query(`
                SELECT hp.id_hoc_phi,
                       hp.so_tien_phai_dong - hp.so_tien_mien_giam AS so_tien_can_dong
                FROM HOC_PHI hp
                JOIN PHAN_LOP pl
                    ON pl.id_tn = hp.id_tn
                   AND pl.id_cau_hinh_nam_hoc = hp.id_cau_hinh_nam_hoc
                   AND pl.trang_thai = 'Đang học'
                JOIN PHAN_CONG_GLV pc
                    ON pc.id_lop = pl.id_lop
                   AND pc.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                   AND pc.id_glv = $1
                WHERE hp.id_tn = $2
                  AND hp.id_cau_hinh_nam_hoc = $3
                FOR UPDATE OF hp
            `, [idGlv, idTn, yearId]);

            if (!rows.length) {
                const error = new Error('Không tìm thấy khoản học phí trong lớp được phân công.');
                error.code = 'FORBIDDEN';
                throw error;
            }

            const fee = rows[0];
            const paidResult = await client.query(`
                SELECT COALESCE(SUM(so_tien), 0) AS tong_da_thu
                FROM THU_HOC_PHI
                WHERE id_hoc_phi = $1
                  AND huy_luc IS NULL
            `, [fee.id_hoc_phi]);
            const remaining = Math.max(
                Number(fee.so_tien_can_dong) - Number(paidResult.rows[0].tong_da_thu),
                0
            );

            if (remaining <= 0) {
                const error = new Error('Khoản học phí này đã được thanh toán đủ.');
                error.code = 'ALREADY_PAID';
                throw error;
            }
            if (amount > remaining) {
                const error = new Error('Số tiền thu vượt quá số học phí còn thiếu.');
                error.code = 'OVERPAYMENT';
                throw error;
            }

            const payment = await client.query(`
                INSERT INTO THU_HOC_PHI (id_hoc_phi, so_tien, hinh_thuc, ghi_chu, thu_boi)
                VALUES ($1, $2, $3, $4, $5)
                RETURNING id_lan_thu
            `, [fee.id_hoc_phi, amount, method, note || null, idTk]);

            await client.query('COMMIT');
            return payment.rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async cancelPayment({ idGlv, idTk, yearId, idTn, paymentId, reason }) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const { rows: feeRows } = await client.query(`
                SELECT hp.id_hoc_phi
                FROM HOC_PHI hp
                JOIN PHAN_LOP pl
                    ON pl.id_tn = hp.id_tn
                   AND pl.id_cau_hinh_nam_hoc = hp.id_cau_hinh_nam_hoc
                   AND pl.trang_thai = 'Đang học'
                JOIN PHAN_CONG_GLV pc
                    ON pc.id_lop = pl.id_lop
                   AND pc.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                   AND pc.id_glv = $1
                WHERE hp.id_tn = $2
                  AND hp.id_cau_hinh_nam_hoc = $3
                FOR UPDATE OF hp
            `, [idGlv, idTn, yearId]);

            if (!feeRows.length) {
                const error = new Error('Không tìm thấy khoản học phí trong lớp được phân công.');
                error.code = 'FORBIDDEN';
                throw error;
            }

            const { rows: paymentRows } = await client.query(`
                SELECT id_lan_thu, huy_luc
                FROM THU_HOC_PHI
                WHERE id_hoc_phi = $1
                  AND id_lan_thu = $2
                FOR UPDATE
            `, [feeRows[0].id_hoc_phi, paymentId]);

            if (!paymentRows.length) {
                const error = new Error('Không tìm thấy khoản thu cần hủy.');
                error.code = 'NOT_FOUND';
                throw error;
            }
            if (paymentRows[0].huy_luc !== null) {
                const error = new Error('Khoản thu này đã được hủy trước đó.');
                error.code = 'ALREADY_CANCELLED';
                throw error;
            }

            const { rows: cancelledRows } = await client.query(`
                UPDATE THU_HOC_PHI
                SET huy_luc = NOW(),
                    huy_boi = $1,
                    ly_do_huy = $2
                WHERE id_lan_thu = $3
                  AND huy_luc IS NULL
                RETURNING id_lan_thu
            `, [idTk, reason, paymentId]);

            if (!cancelledRows.length) {
                const error = new Error('Khoản thu này đã được hủy trước đó.');
                error.code = 'ALREADY_CANCELLED';
                throw error;
            }

            await client.query('COMMIT');
            return cancelledRows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
};

module.exports = HocPhiModel;
