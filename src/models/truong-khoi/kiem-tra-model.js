const pool = require('../../../config/database');

const KiemTraModel = {
	async getExamCount(yearId) {
		const { rows } = await pool.query(`
			SELECT COALESCE(so_luong_bai_ktra, 0)::int AS exam_count
			FROM CAU_HINH_NAM_HOC
			WHERE id_cau_hinh_nam_hoc = $1
		`, [yearId]);
		return rows[0]?.exam_count || 0;
	},

	async getPageData(idTruongKhoi, yearId) {
		const { rows } = await pool.query(`
			SELECT dht.id_hoc_tap, dht.stt_bai_ktra, dht.diem_so,
				   TO_CHAR(dht.ngay_kiem_tra, 'YYYY-MM-DD') AS ngay_kiem_tra,
				   tn.id_tn, pl.id_lop, l.id_khoi,
				   tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
				   l.ten_lop, k.ten_khoi
			FROM PHAN_LOP pl
			JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
			JOIN LOP_HOC l ON l.id_lop = pl.id_lop
			JOIN KHOI k ON k.id_khoi = l.id_khoi
			LEFT JOIN DIEM_HOC_TAP dht
				ON dht.id_tn = pl.id_tn
				AND dht.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
			WHERE pl.id_cau_hinh_nam_hoc = $2
			  AND pl.trang_thai = 'Đang học'
			  AND EXISTS (
				  SELECT 1 FROM PHAN_CONG_TRUONG_KHOI tk
				  WHERE tk.id_glv = $1 AND tk.id_khoi = l.id_khoi
					AND tk.id_cau_hinh_nam_hoc = $2
			  )
			ORDER BY k.stt, l.ten_lop, tn.ten, dht.stt_bai_ktra NULLS FIRST
		`, [idTruongKhoi, yearId]);
		return rows;
	},

	async saveScoreEntry(idTruongKhoi, yearId, classId, studentId, examNumber, score) {
		const client = await pool.connect();
		try {
			await client.query('BEGIN');
			const assignment = await client.query(`
				SELECT 1
				FROM PHAN_CONG_TRUONG_KHOI tk
				JOIN LOP_HOC l ON l.id_khoi = tk.id_khoi
					AND l.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
				JOIN PHAN_LOP pl ON pl.id_lop = l.id_lop
					AND pl.id_cau_hinh_nam_hoc = l.id_cau_hinh_nam_hoc
				WHERE tk.id_glv = $1
				  AND tk.id_cau_hinh_nam_hoc = $2
				  AND l.id_lop = $3
				  AND pl.id_tn = $4
				  AND pl.trang_thai = 'Đang học'
			`, [idTruongKhoi, yearId, classId, studentId]);
			if (!assignment.rows.length) {
				const error = new Error('Thiếu nhi không thuộc lớp trong khối bạn phụ trách.');
				error.code = 'FORBIDDEN';
				throw error;
			}

			const { rows: settings } = await client.query(`
				SELECT COALESCE(so_luong_bai_ktra, 0)::int AS exam_count
				FROM CAU_HINH_NAM_HOC
				WHERE id_cau_hinh_nam_hoc = $1
			`, [yearId]);
			if (!settings.length || examNumber > settings[0].exam_count) {
				const error = new Error('Bài kiểm tra không hợp lệ.');
				error.code = 'INVALID_EXAM';
				throw error;
			}

			const { rows: examDates } = await client.query(`
				SELECT TO_CHAR(MIN(dht.ngay_kiem_tra), 'YYYY-MM-DD') AS exam_date,
					   COUNT(DISTINCT dht.ngay_kiem_tra)::int AS date_count
				FROM PHAN_CONG_TRUONG_KHOI tk
				JOIN LOP_HOC selected_class
					ON selected_class.id_khoi = tk.id_khoi
					AND selected_class.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
				JOIN LOP_HOC grade_class
					ON grade_class.id_khoi = selected_class.id_khoi
					AND grade_class.id_cau_hinh_nam_hoc = selected_class.id_cau_hinh_nam_hoc
				JOIN PHAN_LOP pl
					ON pl.id_lop = grade_class.id_lop
					AND pl.id_cau_hinh_nam_hoc = grade_class.id_cau_hinh_nam_hoc
				JOIN DIEM_HOC_TAP dht
					ON dht.id_tn = pl.id_tn
					AND dht.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
					AND dht.stt_bai_ktra = $4
				WHERE tk.id_glv = $1
				  AND tk.id_cau_hinh_nam_hoc = $2
				  AND selected_class.id_lop = $3
			`, [idTruongKhoi, yearId, classId, examNumber]);
			const examDate = examDates[0]?.exam_date;
			if (!examDate || examDates[0].date_count !== 1) {
				const error = new Error('Trưởng khối cần nhập ngày kiểm tra trước khi lưu điểm.');
				error.code = 'EXAM_DATE_REQUIRED';
				throw error;
			}

			if (score === null) {
				await client.query(`
					UPDATE DIEM_HOC_TAP
					SET diem_so = NULL
					WHERE id_tn = $1 AND id_cau_hinh_nam_hoc = $2 AND stt_bai_ktra = $3
				`, [studentId, yearId, examNumber]);
			} else {
				await client.query(`
					INSERT INTO DIEM_HOC_TAP (stt_bai_ktra, diem_so, ngay_kiem_tra, id_tn, id_cau_hinh_nam_hoc)
					VALUES ($1, $2, $3::date, $4, $5)
					ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, stt_bai_ktra)
					DO UPDATE SET diem_so = EXCLUDED.diem_so,
								  ngay_kiem_tra = EXCLUDED.ngay_kiem_tra
				`, [examNumber, score, examDate, studentId, yearId]);
			}

			await client.query(`
				UPDATE TONG_KET_NAM_HOC
				SET tinh_trang = NULL
				WHERE id_lop = $1 AND id_cau_hinh_nam_hoc = $2
			`, [classId, yearId]);
			await client.query('COMMIT');
		} catch (error) {
			await client.query('ROLLBACK');
			throw error;
		} finally {
			client.release();
		}
	},

	async updateExamDate(idTruongKhoi, yearId, gradeId, examNumber, examDate) {
		const client = await pool.connect();
		try {
			await client.query('BEGIN');
			const assignment = await client.query(`
				SELECT 1
				FROM PHAN_CONG_TRUONG_KHOI
				WHERE id_glv = $1 AND id_cau_hinh_nam_hoc = $2 AND id_khoi = $3
			`, [idTruongKhoi, yearId, gradeId]);
			if (!assignment.rows.length) {
				const error = new Error('Bạn không có quyền cập nhật ngày kiểm tra của khối này.');
				error.code = 'FORBIDDEN';
				throw error;
			}

			const examCount = await this.getExamCount(yearId);
			if (examNumber > examCount) {
				const error = new Error('Bài kiểm tra không hợp lệ.');
				error.code = 'INVALID_EXAM';
				throw error;
			}

			const { rows: classes } = await client.query(`
				SELECT id_lop
				FROM LOP_HOC
				WHERE id_khoi = $1 AND id_cau_hinh_nam_hoc = $2
			`, [gradeId, yearId]);
			const { rowCount: updatedCount } = await client.query(`
				UPDATE DIEM_HOC_TAP dht
				SET ngay_kiem_tra = $1::date
				WHERE dht.id_cau_hinh_nam_hoc = $2
				  AND dht.stt_bai_ktra = $3
				  AND EXISTS (
					  SELECT 1
					  FROM PHAN_LOP pl
					  JOIN LOP_HOC l
						  ON l.id_lop = pl.id_lop
						  AND l.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
					  WHERE pl.id_tn = dht.id_tn
						AND pl.id_cau_hinh_nam_hoc = dht.id_cau_hinh_nam_hoc
						AND l.id_khoi = $4
				  )
			`, [examDate, yearId, examNumber, gradeId]);

			if (examDate) {
				await client.query(`
					INSERT INTO DIEM_HOC_TAP (
						stt_bai_ktra, diem_so, ngay_kiem_tra, id_tn, id_cau_hinh_nam_hoc
					)
					SELECT $1, NULL, $2::date, roster.id_tn, $3
					FROM (
						SELECT DISTINCT pl.id_tn
						FROM PHAN_LOP pl
						JOIN LOP_HOC l
							ON l.id_lop = pl.id_lop
							AND l.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
						WHERE l.id_khoi = $4
						  AND l.id_cau_hinh_nam_hoc = $3
						  AND pl.trang_thai = 'Đang học'
					) roster
					ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, stt_bai_ktra)
					DO UPDATE SET ngay_kiem_tra = EXCLUDED.ngay_kiem_tra
				`, [examNumber, examDate, yearId, gradeId]);
			} else {
				await client.query(`
					DELETE FROM DIEM_HOC_TAP dht
					WHERE dht.id_cau_hinh_nam_hoc = $1
					  AND dht.stt_bai_ktra = $2
					  AND dht.diem_so IS NULL
					  AND EXISTS (
						  SELECT 1
						  FROM PHAN_LOP pl
						  JOIN LOP_HOC l
							  ON l.id_lop = pl.id_lop
							  AND l.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
						  WHERE pl.id_tn = dht.id_tn
							AND pl.id_cau_hinh_nam_hoc = dht.id_cau_hinh_nam_hoc
							AND l.id_khoi = $3
					  )
				`, [yearId, examNumber, gradeId]);
			}

			await client.query('COMMIT');
			return {
				classIds: classes.map(item => String(item.id_lop)),
				updatedCount
			};
		} catch (error) {
			await client.query('ROLLBACK');
			throw error;
		} finally {
			client.release();
		}
	}
};

module.exports = KiemTraModel;
