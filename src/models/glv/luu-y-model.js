const pool = require('../../../config/database');
const { sortStudentsByName } = require('../../utils/student-sorter');

const LuuYModel = {
    async getMonthlyNoteStudents(idGlv, yearId, classId, month) {
        const { rows } = await pool.query(`
            SELECT tn.id_tn, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
                   ly.noi_dung
            FROM PHAN_CONG_GLV pc
            JOIN PHAN_LOP pl
                ON pl.id_lop = pc.id_lop
                AND pl.id_cau_hinh_nam_hoc = pc.id_cau_hinh_nam_hoc
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            LEFT JOIN public.luu_y_thieu_nhi_thang ly
                ON ly.id_tn = pl.id_tn
                AND ly.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                AND ly.thang = $4
            WHERE pc.id_glv = $1
              AND pc.id_cau_hinh_nam_hoc = $2
              AND pc.id_lop = $3
              AND pl.trang_thai = 'Đang học'
            ORDER BY tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
        `, [idGlv, yearId, classId, month]);
        return sortStudentsByName(rows);
    },

    async saveMonthlyNote(idGlv, yearId, classId, month, studentId, content) {
        const { rows } = await pool.query(`
            INSERT INTO public.luu_y_thieu_nhi_thang
                (id_tn, id_cau_hinh_nam_hoc, thang, noi_dung)
            SELECT pl.id_tn, $2, $4, $6::text
            FROM PHAN_CONG_GLV pc
            JOIN PHAN_LOP pl
                ON pl.id_lop = pc.id_lop
                AND pl.id_cau_hinh_nam_hoc = pc.id_cau_hinh_nam_hoc
            WHERE pc.id_glv = $1
              AND pc.id_cau_hinh_nam_hoc = $2
              AND pc.id_lop = $3
              AND pl.id_tn = $5
              AND pl.trang_thai = 'Đang học'
            ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, thang)
            DO UPDATE SET noi_dung = EXCLUDED.noi_dung
            RETURNING id_luu_y
        `, [idGlv, yearId, classId, month, studentId, content]);

        if (!rows.length) {
            const error = new Error('Bạn không có quyền ghi lưu ý cho thiếu nhi này.');
            error.code = 'FORBIDDEN';
            throw error;
        }
    }
};

module.exports = LuuYModel;
