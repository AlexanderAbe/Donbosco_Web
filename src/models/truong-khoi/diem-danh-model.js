const pool = require('../../../config/database');
const LogModel = require('../admin/logs-model');

const isAttendanceDate = value => {
	if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return false;
	const [year, month, day] = value.split('-').map(Number);
	const date = new Date(Date.UTC(year, month - 1, day));
	return date.getUTCFullYear() === year
		&& date.getUTCMonth() === month - 1
		&& date.getUTCDate() === day;
};

const DiemDanhModel = {
	async getPageData(idTruongKhoi, yearId, startDate, endDate) {
		const { rows } = await pool.query(`
			SELECT dd.id_diem_danh, pl.id_tn, pl.id_lop,
				   TO_CHAR(dd.ngay_diem_danh, 'YYYY-MM-DD') AS ngay_diem_danh,
				   dd.loai_buoi,
				   dd.trang_thai, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
				   l.ten_lop, k.ten_khoi
			FROM PHAN_CONG_TRUONG_KHOI tk
			JOIN LOP_HOC l ON l.id_khoi = tk.id_khoi
				AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
			JOIN PHAN_LOP pl ON pl.id_lop = l.id_lop
				AND pl.id_cau_hinh_nam_hoc = l.id_cau_hinh_nam_hoc
			JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
			JOIN KHOI k ON k.id_khoi = l.id_khoi
			LEFT JOIN DIEM_DANH dd ON dd.id_tn = pl.id_tn
				AND dd.id_lop = pl.id_lop
				AND dd.ngay_diem_danh BETWEEN $3::date AND $4::date
			WHERE tk.id_glv = $1
				AND tk.id_cau_hinh_nam_hoc = $2
			ORDER BY dd.ngay_diem_danh DESC NULLS LAST, dd.loai_buoi, k.stt, l.ten_lop,
			         tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
		`, [idTruongKhoi, yearId, startDate, endDate]);
		return rows;
	},

	async getAttendanceForExport(idTruongKhoi, yearId) {
		const { rows } = await pool.query(`
			SELECT dd.id_diem_danh, dd.id_tn, dd.id_lop,
				   TO_CHAR(dd.ngay_diem_danh, 'YYYY-MM-DD') AS ngay_diem_danh,
				   dd.loai_buoi,
				   dd.trang_thai, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
				   l.ten_lop, k.ten_khoi
			FROM DIEM_DANH dd
			JOIN THIEU_NHI tn ON tn.id_tn = dd.id_tn
			JOIN LOP_HOC l ON l.id_lop = dd.id_lop
			JOIN KHOI k ON k.id_khoi = l.id_khoi
			JOIN PHAN_LOP pl ON pl.id_tn = dd.id_tn
				AND pl.id_lop = dd.id_lop
				AND pl.id_cau_hinh_nam_hoc = $2
			WHERE dd.id_lop IN (
				SELECT l2.id_lop
				FROM PHAN_CONG_TRUONG_KHOI tk
				JOIN LOP_HOC l2 ON l2.id_khoi = tk.id_khoi
					AND l2.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
				WHERE tk.id_glv = $1 AND tk.id_cau_hinh_nam_hoc = $2
			)
			ORDER BY dd.ngay_diem_danh DESC, dd.loai_buoi, k.stt, l.ten_lop,
			         tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
		`, [idTruongKhoi, yearId]);
		return rows;
	},

	async saveAttendanceEntry(idTruongKhoi, yearId, classId, studentId, attendanceDate, sessionType, status, auditLog = null) {
		const sessionTypes = ['Lễ Thứ 3', 'Lễ Thứ 5', 'Lễ Chúa Nhật', 'Học Giáo Lý'];
		const statuses = ['Có mặt', 'Đi sớm', 'Đi trễ', 'Vắng phép', 'Vắng không phép'];
		if (!Number.isInteger(idTruongKhoi) || !Number.isInteger(yearId)
			|| !Number.isInteger(classId) || !Number.isInteger(studentId)
			|| !isAttendanceDate(attendanceDate) || !sessionTypes.includes(sessionType)
			|| (status !== null && !statuses.includes(status))) {
			const error = new Error('Thông tin điểm danh không hợp lệ.');
			error.code = 'INVALID_ATTENDANCE';
			throw error;
		}

		const client = await pool.connect();
		try {
			await client.query('BEGIN');
			const assignedStudent = await client.query(`
				SELECT pl.id_tn
				FROM PHAN_CONG_TRUONG_KHOI tk
				JOIN LOP_HOC l ON l.id_khoi = tk.id_khoi
					AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
				JOIN PHAN_LOP pl ON pl.id_lop = l.id_lop
					AND pl.id_cau_hinh_nam_hoc = l.id_cau_hinh_nam_hoc
				WHERE tk.id_glv = $1
				  AND tk.id_cau_hinh_nam_hoc = $2
				  AND l.id_lop = $3
				  AND pl.id_tn = $4
				LIMIT 1
			`, [idTruongKhoi, yearId, classId, studentId]);
			if (!assignedStudent.rows.length) {
				const error = new Error('Thiếu nhi không thuộc lớp trong khối bạn phụ trách.');
				error.code = 'FORBIDDEN';
				throw error;
			}

			if (status === null) {
				await client.query(`
					DELETE FROM DIEM_DANH
					WHERE id_tn = $1 AND id_lop = $2
					  AND ngay_diem_danh = $3 AND loai_buoi = $4::enum_loai_buoi
				`, [studentId, classId, attendanceDate, sessionType]);
			} else {
				await client.query(`
					INSERT INTO DIEM_DANH (ngay_diem_danh, loai_buoi, trang_thai, id_lop, id_tn)
					VALUES ($1, $2::enum_loai_buoi, $3::enum_diem_danh, $4, $5)
					ON CONFLICT (ngay_diem_danh, loai_buoi, id_tn)
					DO UPDATE SET trang_thai = EXCLUDED.trang_thai, id_lop = EXCLUDED.id_lop
				`, [attendanceDate, sessionType, status, classId, studentId]);
			}

			await client.query('CALL sp_tinh_chuyen_can_thang($1, $2, $3)', [
				studentId, Number(attendanceDate.slice(5, 7)), yearId
			]);
			await client.query(`
				UPDATE TONG_KET_NAM_HOC
				SET tinh_trang = NULL
				WHERE id_tn = $1 AND id_lop = $2 AND id_cau_hinh_nam_hoc = $3
			`, [studentId, classId, yearId]);
			if (auditLog) {
				await LogModel.insertLog(client, auditLog.id_tk, auditLog.action, auditLog.status);
			}
			await client.query('COMMIT');
		} catch (error) {
			await client.query('ROLLBACK');
			throw error;
		} finally {
			client.release();
		}
	}
};

module.exports = DiemDanhModel;
