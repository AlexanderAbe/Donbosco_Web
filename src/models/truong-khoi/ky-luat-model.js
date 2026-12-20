const pool = require('../../../config/database');

const KyLuatModel = {
	async getPageData(idTruongKhoi, yearId) {
		const { rows } = await pool.query(`
			SELECT dkl.id_ky_luat, dkl.thang, dkl.diem,
				   tn.id_tn, pl.id_lop,
				   tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
				   l.ten_lop, k.ten_khoi
			FROM PHAN_LOP pl
			JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
			JOIN LOP_HOC l ON l.id_lop = pl.id_lop
			JOIN KHOI k ON k.id_khoi = l.id_khoi
			LEFT JOIN DIEM_KY_LUAT dkl ON dkl.id_tn = pl.id_tn
				AND dkl.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
			WHERE pl.id_cau_hinh_nam_hoc = $2
			  AND EXISTS (
				  SELECT 1 FROM PHAN_CONG_TRUONG_KHOI tk
				  WHERE tk.id_glv = $1 AND tk.id_khoi = l.id_khoi
					AND tk.id_cau_hinh_nam_hoc = $2
			  )
			ORDER BY k.stt, l.ten_lop, tn.ten, tn.ho_va_ten_lot, tn.ten_thanh, dkl.thang
		`, [idTruongKhoi, yearId]);
		return rows;
	}
};

module.exports = KyLuatModel;
