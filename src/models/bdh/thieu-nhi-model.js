const pool = require('../../../config/database');

const validGenders = ['Nam', 'Nữ'];

const ThieuNhiModel = {
    async getAcademicYears() {
        const { rows } = await pool.query(`
            SELECT id_cau_hinh_nam_hoc, nien_khoa
            FROM CAU_HINH_NAM_HOC
            ORDER BY nien_khoa DESC
        `);
        return rows;
    },

    async getKhoiList() {
        const { rows } = await pool.query(`
            SELECT id_khoi, stt, ten_khoi
            FROM KHOI
            WHERE is_active = TRUE
            ORDER BY stt ASC, ten_khoi ASC
        `);
        return rows;
    },

    async getLopList(yearId) {
        const { rows } = await pool.query(`
            SELECT l.id_lop, l.ten_lop, l.id_khoi, k.ten_khoi, k.stt
            FROM LOP_HOC l
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            WHERE l.id_cau_hinh_nam_hoc = $1
            ORDER BY k.stt ASC, l.ten_lop ASC
        `, [yearId]);
        return rows;
    },

    async getPageData({ yearId, khoiId, lopId, gender, search, page, limit }) {
        const values = [yearId];
        const conditions = ['pl.id_cau_hinh_nam_hoc = $1'];

        if (khoiId) {
            values.push(khoiId);
            conditions.push(`l.id_khoi = $${values.length}`);
        }
        if (lopId) {
            values.push(lopId);
            conditions.push(`pl.id_lop = $${values.length}`);
        }
        if (validGenders.includes(gender)) {
            values.push(gender);
            conditions.push(`tn.gioi_tinh = $${values.length}`);
        }
        if (search) {
            values.push(`%${search}%`);
            conditions.push(`(
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) ILIKE $${values.length}
                OR tn.mstn ILIKE $${values.length}
                OR tn.gioi_tinh::TEXT ILIKE $${values.length}
                OR COALESCE(l.ten_lop, '') ILIKE $${values.length}
                OR COALESCE(k.ten_khoi, '') ILIKE $${values.length}
                OR EXISTS (
                    SELECT 1 FROM PHU_HUYNH ph
                    WHERE ph.id_tn = tn.id_tn
                      AND (ph.sdt ILIKE $${values.length} OR ph.ten_ph ILIKE $${values.length})
                )
            )`);
        }

        const countQuery = `
            SELECT COUNT(DISTINCT tn.id_tn)::int AS total
            FROM THIEU_NHI tn
            JOIN PHAN_LOP pl ON pl.id_tn = tn.id_tn
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            WHERE ${conditions.join(' AND ')}
        `;
        const countResult = await pool.query(countQuery, values);
        const total = countResult.rows[0].total;

        const offset = (page - 1) * limit;
        const listValues = [...values, limit, offset];
        const query = `
            SELECT
                tn.id_tn,
                tn.ten_thanh,
                tn.ho_va_ten_lot,
                tn.ten,
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ho_ten,
                tn.gioi_tinh,
                TO_CHAR(tn.ngay_sinh, 'YYYY-MM-DD') AS ngay_sinh, -- Ép kiểu trực tiếp ở đây để tránh lệch múi giờ
                tn.dia_chi,
                tn.mstn,
                l.id_lop,
                l.ten_lop,
                k.id_khoi,
                k.ten_khoi,
                pl.trang_thai,
                COUNT(*) OVER()::int AS filtered_total
            FROM THIEU_NHI tn
            JOIN PHAN_LOP pl ON pl.id_tn = tn.id_tn
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            WHERE ${conditions.join(' AND ')}
            ORDER BY k.stt ASC, l.ten_lop ASC, tn.ten ASC, tn.ho_va_ten_lot ASC
            LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
        `;
        const { rows } = await pool.query(query, listValues);
        return { rows, total };
    },

    async getExportData({ yearId, khoiId, lopId }) {
        const values = [yearId];
        const conditions = ['pl.id_cau_hinh_nam_hoc = $1'];

        if (khoiId) {
            values.push(khoiId);
            conditions.push(`l.id_khoi = $${values.length}`);
        }
        if (lopId) {
            values.push(lopId);
            conditions.push(`pl.id_lop = $${values.length}`);
        }

        const { rows } = await pool.query(`
            SELECT DISTINCT ON (tn.id_tn)
                tn.mstn,
                tn.ten_thanh,
                tn.ho_va_ten_lot,
                tn.ten,
                tn.gioi_tinh,
                TO_CHAR(tn.ngay_sinh, 'DD/MM/YYYY') AS ngay_sinh,
                tn.dia_chi,
                parents.ten_ph_1,
                parents.sdt_1,
                parents.moi_quan_he_1,
                parents.ten_ph_2,
                parents.sdt_2,
                parents.moi_quan_he_2,
                sacraments.ngay_rua_toi,
                sacraments.ngay_xung_toi_ruoc_le,
                sacraments.ngay_them_suc
            FROM THIEU_NHI tn
            JOIN PHAN_LOP pl ON pl.id_tn = tn.id_tn
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            LEFT JOIN LATERAL (
                SELECT
                    MAX(ordered_parents.ten_ph) FILTER (WHERE ordered_parents.parent_number = 1) AS ten_ph_1,
                    MAX(ordered_parents.sdt) FILTER (WHERE ordered_parents.parent_number = 1) AS sdt_1,
                    MAX(ordered_parents.moi_quan_he) FILTER (WHERE ordered_parents.parent_number = 1) AS moi_quan_he_1,
                    MAX(ordered_parents.ten_ph) FILTER (WHERE ordered_parents.parent_number = 2) AS ten_ph_2,
                    MAX(ordered_parents.sdt) FILTER (WHERE ordered_parents.parent_number = 2) AS sdt_2,
                    MAX(ordered_parents.moi_quan_he) FILTER (WHERE ordered_parents.parent_number = 2) AS moi_quan_he_2
                FROM (
                    SELECT ph.ten_ph::text AS ten_ph,
                           ph.sdt::text AS sdt,
                           ph.moi_quan_he::text AS moi_quan_he,
                           ROW_NUMBER() OVER (ORDER BY ph.id_phu_huynh) AS parent_number
                    FROM PHU_HUYNH ph
                    WHERE ph.id_tn = tn.id_tn
                ) ordered_parents
            ) parents ON TRUE
            LEFT JOIN LATERAL (
                SELECT
                    TO_CHAR(MAX(bt.ngay_lanh_nhan) FILTER (WHERE bt.loai_bi_tich::text = 'Rửa tội'), 'DD/MM/YYYY') AS ngay_rua_toi,
                    TO_CHAR(MAX(bt.ngay_lanh_nhan) FILTER (WHERE bt.loai_bi_tich::text = 'Xưng tội & Rước lễ'), 'DD/MM/YYYY') AS ngay_xung_toi_ruoc_le,
                    TO_CHAR(MAX(bt.ngay_lanh_nhan) FILTER (WHERE bt.loai_bi_tich::text = 'Thêm sức'), 'DD/MM/YYYY') AS ngay_them_suc
                FROM BI_TICH bt
                WHERE bt.id_tn = tn.id_tn
            ) sacraments ON TRUE
            WHERE ${conditions.join(' AND ')}
            ORDER BY tn.id_tn, k.stt, l.ten_lop
        `, values);
        return rows;
    },

    async getCaDoanCandidates({ yearId, khoiId, lopId, gender, status, search, page, limit }) {
        const values = [yearId];
        const conditions = [
            'pl.id_cau_hinh_nam_hoc = $1',
            'pl.id_lop IS NOT NULL'
        ];

        if (khoiId) {
            values.push(khoiId);
            conditions.push(`l.id_khoi = $${values.length}`);
        }
        if (lopId) {
            values.push(lopId);
            conditions.push(`pl.id_lop = $${values.length}`);
        }
        if (validGenders.includes(gender)) {
            values.push(gender);
            conditions.push(`tn.gioi_tinh = $${values.length}`);
        }
        if (status === '1' || status === '0') {
            values.push(status === '1');
            conditions.push(`tn.is_ca_doan = $${values.length}`);
        }
        if (search) {
            values.push(`%${search}%`);
            conditions.push(`(
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) ILIKE $${values.length}
                OR tn.mstn ILIKE $${values.length}
                OR l.ten_lop ILIKE $${values.length}
                OR k.ten_khoi ILIKE $${values.length}
            )`);
        }

        const fromWhere = `
            FROM THIEU_NHI tn
            JOIN PHAN_LOP pl ON pl.id_tn = tn.id_tn
            JOIN LOP_HOC l ON l.id_lop = pl.id_lop
            JOIN KHOI k ON k.id_khoi = l.id_khoi
            WHERE ${conditions.join(' AND ')}
        `;
        const countResult = await pool.query(
            `SELECT COUNT(DISTINCT tn.id_tn)::int AS total ${fromWhere}`,
            values,
        );
        const total = countResult.rows[0].total;
        const offset = (page - 1) * limit;
        const listValues = [...values, limit, offset];
        const { rows } = await pool.query(`
            SELECT
                tn.id_tn,
                tn.mstn,
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ho_ten,
                tn.is_ca_doan,
                l.ten_lop,
                k.ten_khoi
            ${fromWhere}
            ORDER BY k.stt ASC, l.ten_lop ASC, tn.ten ASC, tn.ho_va_ten_lot ASC
            LIMIT $${listValues.length - 1} OFFSET $${listValues.length}
        `, listValues);

        return { rows, total };
    },

    async updateCaDoanMembers(yearId, changes) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const ids = changes.map(change => change.id_tn);
            const validStudents = await client.query(`
                SELECT COUNT(DISTINCT pl.id_tn)::int AS total
                FROM PHAN_LOP pl
                WHERE pl.id_cau_hinh_nam_hoc = $1
                  AND pl.id_lop IS NOT NULL
                  AND pl.id_tn = ANY($2::int[])
            `, [yearId, ids]);

            if (validStudents.rows[0].total !== ids.length) {
                const error = new Error('Một hoặc nhiều thiếu nhi không thuộc niên khóa đã chọn.');
                error.code = 'INVALID_STUDENTS';
                throw error;
            }

            const updated = await client.query(`
                UPDATE THIEU_NHI tn
                SET is_ca_doan = item.is_ca_doan
                FROM jsonb_to_recordset($1::jsonb) AS item(id_tn integer, is_ca_doan boolean)
                WHERE tn.id_tn = item.id_tn
                  AND EXISTS (
                      SELECT 1
                      FROM PHAN_LOP pl
                      WHERE pl.id_tn = tn.id_tn
                        AND pl.id_cau_hinh_nam_hoc = $2
                        AND pl.id_lop IS NOT NULL
                  )
            `, [JSON.stringify(changes), yearId]);
            if (updated.rowCount !== changes.length) {
                const error = new Error('Một hoặc nhiều thiếu nhi không thuộc niên khóa đã chọn.');
                error.code = 'INVALID_STUDENTS';
                throw error;
            }
            await client.query('COMMIT');
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async getDetail(idTn, yearId) {
        const studentResult = await pool.query(`
            SELECT id_tn, ten_thanh, ho_va_ten_lot, ten,
                   CONCAT_WS(' ', ten_thanh, ho_va_ten_lot, ten) AS ho_ten,
                   gioi_tinh, TO_CHAR(ngay_sinh, 'YYYY-MM-DD') AS ngay_sinh, dia_chi, mstn
            FROM THIEU_NHI
            WHERE id_tn = $1
        `, [idTn]);

        if (!studentResult.rows.length) return null;

        const [parents, sacraments, classHistory, scores] = await Promise.all([
            pool.query(`
                SELECT ten_ph, sdt, moi_quan_he
                FROM PHU_HUYNH
                WHERE id_tn = $1
                ORDER BY id_phu_huynh ASC
            `, [idTn]),
            pool.query(`
                SELECT loai_bi_tich, TO_CHAR(ngay_lanh_nhan, 'YYYY-MM-DD') AS ngay_lanh_nhan
                FROM BI_TICH
                WHERE id_tn = $1
                ORDER BY ngay_lanh_nhan ASC NULLS LAST, id_bi_tich ASC
            `, [idTn]),
            pool.query(`
                SELECT c.nien_khoa, l.ten_lop, k.ten_khoi, pl.trang_thai
                FROM PHAN_LOP pl
                JOIN CAU_HINH_NAM_HOC c ON c.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                JOIN LOP_HOC l ON l.id_lop = pl.id_lop
                JOIN KHOI k ON k.id_khoi = l.id_khoi
                WHERE pl.id_tn = $1
                ORDER BY c.nien_khoa DESC
            `, [idTn]),
            pool.query(`
                SELECT c.nien_khoa, l.ten_lop, k.ten_khoi,
                       tk.diem_hoc_tap, tk.diem_chuyen_can, tk.diem_ky_luat,
                       tk.diem_tong, tk.tinh_trang, pl.trang_thai
                FROM TONG_KET_NAM_HOC tk
                LEFT JOIN CAU_HINH_NAM_HOC c ON c.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
                LEFT JOIN LOP_HOC l ON l.id_lop = tk.id_lop
                LEFT JOIN KHOI k ON k.id_khoi = l.id_khoi
                LEFT JOIN PHAN_LOP pl ON pl.id_tn = tk.id_tn
                    AND pl.id_lop = tk.id_lop
                    AND pl.id_cau_hinh_nam_hoc = tk.id_cau_hinh_nam_hoc
                WHERE tk.id_tn = $1
                ORDER BY c.nien_khoa DESC NULLS LAST
            `, [idTn])
        ]);

        return {
            student: studentResult.rows[0],
            parents: parents.rows,
            sacraments: sacraments.rows,
            classHistory: classHistory.rows,
            scores: scores.rows,
            selectedYearId: yearId
        };
    },

    async updateStudent(idTn, yearId, data) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const assignment = await client.query(`
                SELECT id_phan_lop
                FROM PHAN_LOP
                WHERE id_tn = $1 AND id_cau_hinh_nam_hoc = $2
                LIMIT 1
            `, [idTn, yearId]);
            if (!assignment.rows.length) throw new Error('Không tìm thấy phân lớp của thiếu nhi trong niên khóa này.');
            if (!String(data.ten || '').trim()) throw new Error('Tên thiếu nhi không được để trống.');
            if (!validGenders.includes(data.gioi_tinh)) throw new Error('Giới tính thiếu nhi không hợp lệ.');

            await client.query(`
                UPDATE THIEU_NHI
                SET ten_thanh = $1, ho_va_ten_lot = $2, ten = $3,
                    gioi_tinh = $4, ngay_sinh = $5, dia_chi = $6
                WHERE id_tn = $7
            `, [data.ten_thanh || null, data.ho_va_ten_lot || null, String(data.ten).trim(),
                data.gioi_tinh, data.ngay_sinh || null, data.dia_chi || null, idTn]);

            const statuses = ['Đang học', 'Chuyển xứ', 'Nghỉ học'];
            if (!statuses.includes(data.trang_thai)) throw new Error('Trạng thái thiếu nhi không hợp lệ.');
            await client.query('UPDATE PHAN_LOP SET trang_thai = $1 WHERE id_phan_lop = $2', [data.trang_thai, assignment.rows[0].id_phan_lop]);

            await client.query('DELETE FROM PHU_HUYNH WHERE id_tn = $1', [idTn]);
            for (const parent of Array.isArray(data.phu_huynh) ? data.phu_huynh : []) {
                if (String(parent.ten_ph || '').trim() || String(parent.sdt || '').trim()) {
                    await client.query(`
                        INSERT INTO PHU_HUYNH (sdt, id_tn, ten_ph, moi_quan_he)
                        VALUES ($1, $2, $3, $4)
                    `, [parent.sdt || null, idTn, parent.ten_ph || null, parent.moi_quan_he || null]);
                }
            }

            await client.query('DELETE FROM BI_TICH WHERE id_tn = $1', [idTn]);
            for (const sacrament of Array.isArray(data.bi_tich) ? data.bi_tich : []) {
                if (sacrament.loai_bi_tich && sacrament.ngay_lanh_nhan) {
                    await client.query(`
                        INSERT INTO BI_TICH (loai_bi_tich, ngay_lanh_nhan, id_tn)
                        VALUES ($1, $2, $3)
                    `, [sacrament.loai_bi_tich, sacrament.ngay_lanh_nhan, idTn]);
                }
            }

            await client.query('COMMIT');
            return { message: 'Đã cập nhật thông tin thiếu nhi.' };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async importExcelData(danhSach, yearId) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            let importedCount = 0;

            for (const item of danhSach) {
                // Kiểm tra bắt buộc ngày sinh không được null/trống
                if (!item.ngaySinh || isNaN(new Date(item.ngaySinh).getTime())) {
                    throw new Error(`Thiếu hoặc sai định dạng ngày sinh cho thiếu nhi: ${item.hoVaTenLot || ''} ${item.ten || ''}`);
                }

                let idTn;
                
                // 1. Kiểm tra thiếu nhi qua MSTN hoặc (Họ tên + Ngày sinh) để tránh trùng lặp
                if (item.mstn) {
                    const checkExistByMstn = await client.query(
                        `SELECT id_tn FROM THIEU_NHI WHERE mstn = $1`,
                        [item.mstn]
                    );
                    if (checkExistByMstn.rows.length > 0) {
                        idTn = checkExistByMstn.rows[0].id_tn;
                    }
                }

                // Nếu không tìm thấy bằng MSTN, thử tìm theo Họ tên + Ngày sinh
                if (!idTn && item.hoVaTenLot && item.ten && item.ngaySinh) {
                    const checkExistByName = await client.query(
                        `SELECT id_tn FROM THIEU_NHI WHERE ho_va_ten_lot = $1 AND ten = $2 AND ngay_sinh = $3`,
                        [item.hoVaTenLot, item.ten, item.ngaySinh]
                    );
                    if (checkExistByName.rows.length > 0) {
                        idTn = checkExistByName.rows[0].id_tn;
                    }
                }

                // 2. Nếu đã tồn tại -> UPDATE thông tin mới nhất
                if (idTn) {
                    await client.query(`
                        UPDATE THIEU_NHI 
                        SET ten_thanh = $1, ho_va_ten_lot = $2, ten = $3, gioi_tinh = $4, ngay_sinh = $5, dia_chi = $6, mstn = COALESCE($7, mstn)
                        WHERE id_tn = $8
                    `, [item.tenThanh, item.hoVaTenLot, item.ten, item.gioiTinh || 'Nam', item.ngaySinh, item.diaChi, item.mstn, idTn]);
                } else {
                    // Nếu chưa có -> INSERT mới
                    const insertTnResult = await client.query(`
                        INSERT INTO THIEU_NHI (ten_thanh, ho_va_ten_lot, ten, gioi_tinh, ngay_sinh, dia_chi, mstn)
                        VALUES ($1, $2, $3, $4, $5, $6, $7)
                        RETURNING id_tn
                    `, [
                        item.tenThanh || null, 
                        item.hoVaTenLot || null, 
                        item.ten || null, 
                        item.gioiTinh || 'Nam', 
                        item.ngaySinh, 
                        item.diaChi || null, 
                        item.mstn || null 
                    ]);
                    idTn = insertTnResult.rows[0].id_tn;
                }

                // 3. Xử lý Phân lớp
                if (item.idLop) {
                    const checkPhanLop = await client.query(`
                        SELECT id_phan_lop FROM PHAN_LOP 
                        WHERE id_tn = $1 AND id_cau_hinh_nam_hoc = $2
                    `, [idTn, yearId]);

                    if (checkPhanLop.rows.length > 0) {
                        await client.query(`
                            UPDATE PHAN_LOP SET id_lop = $1 
                            WHERE id_tn = $2 AND id_cau_hinh_nam_hoc = $3
                        `, [item.idLop, idTn, yearId]);
                    } else {
                        await client.query(`
                            INSERT INTO PHAN_LOP (id_tn, id_lop, id_cau_hinh_nam_hoc)
                            VALUES ($1, $2, $3)
                        `, [idTn, item.idLop, yearId]);
                    }
                }

                // 4. Xử lý danh sách Phụ huynh (Xử lý an toàn với số điện thoại null/trống)
                if (item.phuHuynh && item.phuHuynh.length > 0) {
                    for (const ph of item.phuHuynh) {
                        let checkPh;
                        if (ph.sdt) {
                            checkPh = await client.query(`
                                SELECT id_phu_huynh FROM PHU_HUYNH WHERE id_tn = $1 AND sdt = $2
                            `, [idTn, ph.sdt]);
                        } else {
                            checkPh = await client.query(`
                                SELECT id_phu_huynh FROM PHU_HUYNH WHERE id_tn = $1 AND (sdt IS NULL OR sdt = '') AND ten_ph = $2
                            `, [idTn, ph.tenPhuHuynh || '']);
                        }

                        if (checkPh.rows.length > 0) {
                            await client.query(`
                                UPDATE PHU_HUYNH 
                                SET ten_ph = $1, moi_quan_he = $2
                                WHERE id_phu_huynh = $3
                            `, [ph.tenPhuHuynh, ph.moiQuanHe, checkPh.rows[0].id_phu_huynh]);
                        } else {
                            await client.query(`
                                INSERT INTO PHU_HUYNH (sdt, id_tn, ten_ph, moi_quan_he)
                                VALUES ($1, $2, $3, $4)
                            `, [ph.sdt || null, idTn, ph.tenPhuHuynh || null, ph.moiQuanHe]);
                        }
                    }
                }

                // 5. Xử lý danh sách Bí tích
                if (item.biTich && item.biTich.length > 0) {
                    for (const bt of item.biTich) {
                        const checkBt = await client.query(`
                            SELECT id_bi_tich FROM BI_TICH WHERE id_tn = $1 AND loai_bi_tich = $2
                        `, [idTn, bt.loaiBiTich]);

                        if (checkBt.rows.length > 0) {
                            await client.query(`
                                UPDATE BI_TICH 
                                SET ngay_lanh_nhan = $1
                                WHERE id_bi_tich = $2
                            `, [bt.ngayLanhNhan, checkBt.rows[0].id_bi_tich]);
                        } else {
                            await client.query(`
                                INSERT INTO BI_TICH (loai_bi_tich, ngay_lanh_nhan, id_tn)
                                VALUES ($1, $2, $3)
                            `, [bt.loaiBiTich, bt.ngayLanhNhan, idTn]);
                        }
                    }
                }

                importedCount++;
            }

            await client.query('COMMIT');
            return { success: true, count: importedCount };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }
};

module.exports = ThieuNhiModel;