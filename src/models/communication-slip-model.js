const pool = require('../../config/database');

const CommunicationSlipModel = {
    async getMonthlySlips(role, userId, yearId, month, startYear, endYear) {
        if (!['glv', 'truong-khoi'].includes(role)) {
            throw new Error('Vai trò in phiếu liên lạc không hợp lệ.');
        }

        const { rows } = await pool.query(`
            WITH assigned_classes AS (
                SELECT DISTINCT l.id_lop, l.ten_lop, k.id_khoi, k.ten_khoi
                FROM LOP_HOC l
                JOIN KHOI k ON k.id_khoi = l.id_khoi
                WHERE l.id_cau_hinh_nam_hoc = $2
                  AND (
                      ($6 = 'glv' AND EXISTS (
                          SELECT 1
                          FROM PHAN_CONG_GLV pc
                          WHERE pc.id_glv = $1
                            AND pc.id_lop = l.id_lop
                            AND pc.id_cau_hinh_nam_hoc = $2
                      ))
                      OR ($6 = 'truong-khoi' AND EXISTS (
                          SELECT 1
                          FROM PHAN_CONG_TRUONG_KHOI tk
                          WHERE tk.id_glv = $1
                            AND tk.id_khoi = l.id_khoi
                            AND tk.id_cau_hinh_nam_hoc = $2
                      ))
                  )
            ), class_contacts AS (
                SELECT assigned.id_lop,
                       COALESCE(STRING_AGG(
                           DISTINCT NULLIF(BTRIM(CONCAT_WS(
                               ' ', leader.ten_thanh, leader.ho_va_ten_lot, leader.ten
                           )), ''),
                           ', '
                       ), '') AS truong_khoi,
                       COALESCE(ARRAY_AGG(
                           DISTINCT NULLIF(BTRIM(CONCAT_WS(
                               ' ', teacher.ten_thanh, teacher.ho_va_ten_lot, teacher.ten
                           )), '')
                           ORDER BY NULLIF(BTRIM(CONCAT_WS(
                               ' ', teacher.ten_thanh, teacher.ho_va_ten_lot, teacher.ten
                           )), '')
                       ) FILTER (WHERE teacher.id_glv IS NOT NULL), ARRAY[]::text[]) AS glv_phu_trach
                FROM assigned_classes assigned
                LEFT JOIN PHAN_CONG_TRUONG_KHOI pk
                    ON pk.id_khoi = assigned.id_khoi
                    AND pk.id_cau_hinh_nam_hoc = $2
                    AND pk.is_truong_khoi_chinh = TRUE
                LEFT JOIN GLV leader ON leader.id_glv = pk.id_glv
                LEFT JOIN PHAN_CONG_GLV pc
                    ON pc.id_lop = assigned.id_lop
                    AND pc.id_cau_hinh_nam_hoc = $2
                LEFT JOIN GLV teacher ON teacher.id_glv = pc.id_glv
                GROUP BY assigned.id_lop
            ), assigned_students AS (
                SELECT DISTINCT pl.id_tn, pl.id_lop, tn.mstn,
                       tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
                       assigned.ten_lop, assigned.ten_khoi,
                       contacts.truong_khoi, contacts.glv_phu_trach
                FROM assigned_classes assigned
                JOIN PHAN_LOP pl
                    ON pl.id_lop = assigned.id_lop
                    AND pl.id_cau_hinh_nam_hoc = $2
                JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
                JOIN class_contacts contacts ON contacts.id_lop = assigned.id_lop
            )
            SELECT student.id_tn, student.id_lop, student.mstn,
                   student.ten_thanh, student.ho_va_ten_lot, student.ten,
                   student.ten_lop, student.ten_khoi,
                   student.truong_khoi, student.glv_phu_trach,
                   learning.diem_gl,
                   learning.diem_gl_cac_bai,
                   discipline.diem AS diem_kl,
                   attendance.diem_chuyen_can AS diem_cc,
                   note.noi_dung AS luu_y
            FROM assigned_students student
            LEFT JOIN LATERAL (
                SELECT ROUND(AVG(dht.diem_so), 2) AS diem_gl,
                       COALESCE(
                           ARRAY_AGG(dht.diem_so ORDER BY dht.stt_bai_ktra)
                               FILTER (WHERE dht.diem_so IS NOT NULL),
                           ARRAY[]::numeric[]
                       ) AS diem_gl_cac_bai
                FROM DIEM_HOC_TAP dht
                WHERE dht.id_tn = student.id_tn
                  AND dht.id_cau_hinh_nam_hoc = $2
                  AND EXTRACT(MONTH FROM dht.ngay_kiem_tra)::int = $3::int
                  AND EXTRACT(YEAR FROM dht.ngay_kiem_tra)::int =
                      CASE WHEN $3::int >= 9 THEN $4::int ELSE $5::int END
            ) learning ON TRUE
            LEFT JOIN DIEM_KY_LUAT discipline
                ON discipline.id_tn = student.id_tn
                AND discipline.id_cau_hinh_nam_hoc = $2
                AND discipline.thang = $3::int
            LEFT JOIN DIEM_CHUYEN_CAN attendance
                ON attendance.id_tn = student.id_tn
                AND attendance.id_cau_hinh_nam_hoc = $2
                AND attendance.thang = $3::int
            LEFT JOIN public.luu_y_thieu_nhi_thang note
                ON note.id_tn = student.id_tn
                AND note.id_cau_hinh_nam_hoc = $2
                AND note.thang = $3::int
            ORDER BY student.ten_khoi, student.ten_lop, student.ten,
                     student.ho_va_ten_lot, student.ten_thanh
        `, [userId, yearId, month, startYear, endYear, role]);
        return rows;
    }
};

module.exports = CommunicationSlipModel;
