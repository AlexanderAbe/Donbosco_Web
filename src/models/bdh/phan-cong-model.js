const pool = require('../../../config/database');

const PhanCongModel = {
    async getAcademicYears() {
        const { rows } = await pool.query(`
            SELECT id_cau_hinh_nam_hoc, nien_khoa
            FROM CAU_HINH_NAM_HOC
            ORDER BY nien_khoa DESC
        `);
        return rows;
    },

    async getPageData(idCauHinhNamHoc) {
        const [classes, glvList, classAssignments, truongKhoiList] = await Promise.all([
            pool.query(`
                SELECT l.id_lop, l.ten_lop, l.id_khoi, k.stt, k.ten_khoi
                FROM LOP_HOC l
                LEFT JOIN KHOI k ON k.id_khoi = l.id_khoi
                WHERE l.id_cau_hinh_nam_hoc = $1
                ORDER BY k.stt ASC NULLS LAST, l.ten_lop ASC
            `, [idCauHinhNamHoc]),
            pool.query(`
                SELECT id_glv, CONCAT_WS(' ', ten_thanh, ho_va_ten_lot, ten) AS ho_ten
                FROM GLV
                WHERE trang_thai = 'Đang hoạt động'
                ORDER BY ten ASC, ho_va_ten_lot ASC, ten_thanh ASC
            `),
            pool.query(`
                SELECT pc.id_phan_cong_glv, pc.id_glv, pc.id_lop,
                       CONCAT_WS(' ', g.ten_thanh, g.ho_va_ten_lot, g.ten) AS ho_ten
                FROM PHAN_CONG_GLV pc
                JOIN GLV g ON g.id_glv = pc.id_glv
                JOIN LOP_HOC l ON l.id_lop = pc.id_lop
                WHERE pc.id_cau_hinh_nam_hoc = $1
                  AND l.id_cau_hinh_nam_hoc = $1
                ORDER BY pc.id_phan_cong_glv ASC
            `, [idCauHinhNamHoc]),
            pool.query(`
                SELECT k.id_khoi, k.stt, k.ten_khoi,
                       pk.id_phan_cong_truong, pk.id_glv,
                       pk.is_truong_khoi_chinh,
                       CONCAT_WS(' ', g.ten_thanh, g.ho_va_ten_lot, g.ten) AS ho_ten
                FROM KHOI k
                LEFT JOIN PHAN_CONG_TRUONG_KHOI pk
                    ON pk.id_khoi = k.id_khoi
                   AND pk.id_cau_hinh_nam_hoc = $1
                LEFT JOIN GLV g ON g.id_glv = pk.id_glv
                WHERE k.is_active = TRUE
                ORDER BY k.stt ASC, k.ten_khoi ASC
            `, [idCauHinhNamHoc])
        ]);

        // Lấy thêm thông tin các GLV đang dạy lớp nào thuộc khối nào để lọc dropdown Trưởng khối
        const khoiGlvMappingRes = await pool.query(`
            SELECT DISTINCT l.id_khoi, pc.id_glv
            FROM PHAN_CONG_GLV pc
            JOIN LOP_HOC l ON l.id_lop = pc.id_lop
            WHERE pc.id_cau_hinh_nam_hoc = $1 AND l.id_cau_hinh_nam_hoc = $1
        `, [idCauHinhNamHoc]);

        return {
            classes: classes.rows,
            glvList: glvList.rows,
            classAssignments: classAssignments.rows,
            truongKhoiList: truongKhoiList.rows,
            khoiGlvMapping: khoiGlvMappingRes.rows // Truyền thêm mảng ánh xạ này ra
        };
    },

    async assignGlv(idGlv, idLop, idCauHinhNamHoc) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const glvResult = await client.query(`
                SELECT id_glv
                FROM GLV
                WHERE id_glv = $1 AND trang_thai = 'Đang hoạt động'
                FOR UPDATE
            `, [idGlv]);
            if (!glvResult.rows.length) {
                throw new Error('Chỉ có thể phân công giáo lý viên đang hoạt động.');
            }

            const { rows } = await client.query(`
                INSERT INTO PHAN_CONG_GLV (id_glv, id_lop, id_cau_hinh_nam_hoc)
                SELECT $1, id_lop, $3
                FROM LOP_HOC
                WHERE id_lop = $2 AND id_cau_hinh_nam_hoc = $3
                RETURNING id_phan_cong_glv
            `, [idGlv, idLop, idCauHinhNamHoc]);
            if (!rows.length) {
                throw new Error('Lớp không thuộc niên khóa đã chọn.');
            }

            await client.query('COMMIT');
            return rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async assignGlvBulk(idGlvList, idLop, idCauHinhNamHoc) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const activeGlvResult = await client.query(`
                SELECT id_glv
                FROM GLV
                WHERE id_glv = ANY($1::int[])
                  AND trang_thai = 'Đang hoạt động'
                ORDER BY id_glv
                FOR UPDATE
            `, [idGlvList]);

            if (!activeGlvResult.rows.length) {
                throw new Error('Các GLV đã chọn không còn ở trạng thái hoạt động.');
            }

            const { rows } = await client.query(`
                INSERT INTO PHAN_CONG_GLV (id_glv, id_lop, id_cau_hinh_nam_hoc)
                SELECT g.id_glv, l.id_lop, $3
                FROM GLV g
                CROSS JOIN LOP_HOC l
                WHERE g.id_glv = ANY($1::int[])
                  AND g.trang_thai = 'Đang hoạt động'
                  AND l.id_lop = $2
                  AND l.id_cau_hinh_nam_hoc = $3
                ON CONFLICT DO NOTHING
                RETURNING id_phan_cong_glv
            `, [idGlvList, idLop, idCauHinhNamHoc]);

            await client.query('COMMIT');
            return rows.length;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async removeGlv(idPhanCong, idCauHinhNamHoc) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const { rows } = await client.query(`
                DELETE FROM PHAN_CONG_GLV
                WHERE id_phan_cong_glv = $1 AND id_cau_hinh_nam_hoc = $2
                RETURNING id_glv
            `, [idPhanCong, idCauHinhNamHoc]);

            if (rows.length) {
                await client.query(`
                    DELETE FROM PHAN_CONG_TRUONG_KHOI
                    WHERE id_glv = $1 AND id_cau_hinh_nam_hoc = $2
                `, [rows[0].id_glv, idCauHinhNamHoc]);
            }

            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async assignTruongKhoi(idGlv, idKhoi, idCauHinhNamHoc) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const blockResult = await client.query(`
                SELECT id_khoi
                FROM KHOI
                WHERE id_khoi = $1 AND is_active = TRUE
                FOR UPDATE
            `, [idKhoi]);
            if (!blockResult.rows.length) {
                throw new Error('Khối không hợp lệ hoặc đang tạm ngưng.');
            }

            const glvResult = await client.query(`
                SELECT id_glv
                FROM GLV
                WHERE id_glv = $1 AND trang_thai = 'Đang hoạt động'
                FOR UPDATE
            `, [idGlv]);
            if (!glvResult.rows.length) {
                throw new Error('Chỉ có thể phân công giáo lý viên đang hoạt động.');
            }

            const countRes = await client.query(`
                SELECT COUNT(*) AS total
                FROM PHAN_CONG_TRUONG_KHOI
                WHERE id_khoi = $1 AND id_cau_hinh_nam_hoc = $2
            `, [idKhoi, idCauHinhNamHoc]);

            if (Number.parseInt(countRes.rows[0].total, 10) >= 3) {
                throw new Error('Mỗi khối chỉ được phép chọn tối đa 3 Trưởng khối.');
            }

            const { rows } = await client.query(`
                INSERT INTO PHAN_CONG_TRUONG_KHOI (
                    id_glv, id_khoi, id_cau_hinh_nam_hoc, is_truong_khoi_chinh
                )
                SELECT
                    $1,
                    id_khoi,
                    $3,
                    NOT EXISTS (
                        SELECT 1
                        FROM PHAN_CONG_TRUONG_KHOI
                        WHERE id_khoi = $2
                          AND id_cau_hinh_nam_hoc = $3
                          AND is_truong_khoi_chinh = TRUE
                    )
                FROM KHOI
                WHERE id_khoi = $2 AND is_active = TRUE
                RETURNING id_phan_cong_truong, is_truong_khoi_chinh
            `, [idGlv, idKhoi, idCauHinhNamHoc]);

            if (!rows.length) {
                throw new Error('Khối không hợp lệ hoặc đang tạm ngưng.');
            }

            await client.query('COMMIT');
            return rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async setTruongKhoiChinh(idPhanCongTruong, idCauHinhNamHoc) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const assignmentResult = await client.query(`
                SELECT id_khoi
                FROM PHAN_CONG_TRUONG_KHOI
                WHERE id_phan_cong_truong = $1
                  AND id_cau_hinh_nam_hoc = $2
            `, [idPhanCongTruong, idCauHinhNamHoc]);

            if (!assignmentResult.rows.length) {
                throw new Error('Không tìm thấy phân công trưởng khối.');
            }

            const idKhoi = assignmentResult.rows[0].id_khoi;
            await client.query(`
                SELECT id_khoi
                FROM KHOI
                WHERE id_khoi = $1
                FOR UPDATE
            `, [idKhoi]);

            const lockedAssignment = await client.query(`
                SELECT id_phan_cong_truong
                FROM PHAN_CONG_TRUONG_KHOI
                WHERE id_phan_cong_truong = $1
                  AND id_khoi = $2
                  AND id_cau_hinh_nam_hoc = $3
                FOR UPDATE
            `, [idPhanCongTruong, idKhoi, idCauHinhNamHoc]);

            if (!lockedAssignment.rows.length) {
                throw new Error('Phân công trưởng khối đã thay đổi. Vui lòng tải lại trang.');
            }

            await client.query(`
                UPDATE PHAN_CONG_TRUONG_KHOI
                SET is_truong_khoi_chinh = FALSE
                WHERE id_khoi = $1
                  AND id_cau_hinh_nam_hoc = $2
                  AND is_truong_khoi_chinh = TRUE
            `, [idKhoi, idCauHinhNamHoc]);

            const { rows } = await client.query(`
                UPDATE PHAN_CONG_TRUONG_KHOI
                SET is_truong_khoi_chinh = TRUE
                WHERE id_phan_cong_truong = $1
                  AND id_khoi = $2
                  AND id_cau_hinh_nam_hoc = $3
                RETURNING id_phan_cong_truong
            `, [idPhanCongTruong, idKhoi, idCauHinhNamHoc]);

            if (!rows.length) {
                throw new Error('Không thể đặt trưởng khối chính.');
            }

            await client.query('COMMIT');
            return rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async removeTruongKhoi(idPhanCong, idCauHinhNamHoc) {
        await pool.query(`
            DELETE FROM PHAN_CONG_TRUONG_KHOI
            WHERE id_phan_cong_truong = $1 AND id_cau_hinh_nam_hoc = $2
        `, [idPhanCong, idCauHinhNamHoc]);
    }
};

module.exports = PhanCongModel;
