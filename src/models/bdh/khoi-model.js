// khoi-model.js
const pool = require('../../../config/database');

const Khoi = {
    // 1. Lấy danh sách khối theo trạng thái is_active (true hoặc false)
    async getByStatus(isActive) {
        const query = `
            SELECT
                k.id_khoi,
                k.stt,
                k.ten_khoi,
                k.is_active,
                k.is_bi_tich,
                k.id_nganh,
                n.ten_nganh,
                n.is_active AS nganh_is_active
            FROM KHOI k
            LEFT JOIN NGANH n ON n.id_nganh = k.id_nganh
            WHERE k.is_active = $1
            ORDER BY k.stt ASC
        `;
        const { rows } = await pool.query(query, [isActive]);
        return rows;
    },

    async assignNganh(idKhoi, idNganh) {
        const query = `
            UPDATE KHOI k
            SET id_nganh = $2
            WHERE k.id_khoi = $1
              AND (
                  $2::INT IS NULL
                  OR EXISTS (
                      SELECT 1
                      FROM NGANH n
                      WHERE n.id_nganh = $2
                        AND (n.is_active = TRUE OR n.id_nganh = k.id_nganh)
                  )
              )
            RETURNING k.id_khoi
        `;
        const { rows } = await pool.query(query, [idKhoi, idNganh]);
        return rows[0];
    },

    // 2. Thêm mới khối
    async create(stt, tenKhoi) {
        const query = `
            INSERT INTO KHOI (stt, ten_khoi)
            VALUES ($1, $2)
            RETURNING *
        `;
        const { rows } = await pool.query(query, [stt, tenKhoi]);
        return rows[0];
    },

    // 3. Cập nhật tên khối
    async update(id, tenKhoi) {
        const query = `
            UPDATE KHOI 
            SET ten_khoi = $1 
            WHERE id_khoi = $2 
            RETURNING *
        `;
        const { rows } = await pool.query(query, [tenKhoi, id]);
        return rows[0];
    },

    async updateSettings(id, tenKhoi, idNganh, isSacrament, isActive) {
        const query = `
            UPDATE KHOI k
            SET ten_khoi = $2,
                id_nganh = CASE
                    WHEN $3::INT IS NULL THEN NULL
                    ELSE $3
                END,
                is_bi_tich = $4,
                is_active = $5
            WHERE k.id_khoi = $1
              AND (
                  $3::INT IS NULL
                  OR EXISTS (
                      SELECT 1
                      FROM NGANH n
                      WHERE n.id_nganh = $3
                        AND (n.is_active = TRUE OR n.id_nganh = k.id_nganh)
                  )
              )
            RETURNING k.*
        `;
        const { rows } = await pool.query(query, [id, tenKhoi, idNganh, isSacrament, isActive]);
        return rows[0];
    },

    // 4. Bật/Tắt trạng thái (Chuyển qua lại giữa hoạt động và không hoạt động)
    async toggleActive(id, isActive) {
        const query = `
            UPDATE KHOI 
            SET is_active = $1 
            WHERE id_khoi = $2 
            RETURNING *
        `;
        const { rows } = await pool.query(query, [isActive, id]);
        return rows[0];
    },

    async toggleSacrament(id, isSacrament) {
        const { rows } = await pool.query(`
            UPDATE KHOI
            SET is_bi_tich = $1
            WHERE id_khoi = $2
            RETURNING *
        `, [isSacrament, id]);
        return rows[0];
    },

    // 5. Tìm theo ID
    async getById(id) {
        const query = 'SELECT * FROM KHOI WHERE id_khoi = $1';
        const { rows } = await pool.query(query, [id]);
        return rows[0];
    }
};

module.exports = Khoi;