const pool = require('../../../config/database');

const LuuYModel = {
    async getMonthlyNoteStudents(idTruongKhoi, yearId, month) {
        const { rows } = await pool.query(`
            SELECT tn.id_tn, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
                   pl.id_lop, l.ten_lop, k.ten_khoi, ly.noi_dung
            FROM PHAN_LOP pl
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            LEFT JOIN public.luu_y_thieu_nhi_thang ly
                ON ly.id_tn = pl.id_tn
                AND ly.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                AND ly.thang = $3
            WHERE pl.id_cau_hinh_nam_hoc = $2
              AND EXISTS (
                  SELECT 1
                  FROM PHAN_CONG_TRUONG_KHOI tk
                  WHERE tk.id_glv = $1
                    AND tk.id_khoi = l.id_khoi
                    AND tk.id_cau_hinh_nam_hoc = $2
              )
            ORDER BY k.stt, l.ten_lop, tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
        `, [idTruongKhoi, yearId, month]);
        return rows;
    },

    async saveMonthlyNote(idTruongKhoi, yearId, classId, studentId, month, content) {
        const { rows } = await pool.query(`
            INSERT INTO public.luu_y_thieu_nhi_thang
                (id_tn, id_cau_hinh_nam_hoc, thang, noi_dung)
            SELECT pl.id_tn, $3, $4, $6::text
            FROM PHAN_LOP pl
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            WHERE pl.id_tn = $1
              AND pl.id_lop = $2
              AND pl.id_cau_hinh_nam_hoc = $3
              AND EXISTS (
                  SELECT 1
                  FROM PHAN_CONG_TRUONG_KHOI tk
                  WHERE tk.id_glv = $5
                    AND tk.id_khoi = l.id_khoi
                    AND tk.id_cau_hinh_nam_hoc = $3
              )
            ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, thang)
            DO UPDATE SET noi_dung = EXCLUDED.noi_dung
            RETURNING id_luu_y
        `, [studentId, classId, yearId, month, idTruongKhoi, content]);

        if (!rows.length) {
            const error = new Error('Bạn không có quyền ghi lưu ý cho thiếu nhi này.');
            error.code = 'FORBIDDEN';
            throw error;
        }
    }
};

module.exports = LuuYModel;
