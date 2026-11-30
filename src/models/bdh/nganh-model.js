const pool = require('../../../config/database');

const NganhModel = {
    async getAll() {
        const query = `
            SELECT
                n.id_nganh,
                n.ten_nganh,
                n.is_active,
                COUNT(k.id_khoi) FILTER (WHERE k.is_active = TRUE)::INT AS khoi_count
            FROM NGANH n
            LEFT JOIN KHOI k ON k.id_nganh = n.id_nganh
            GROUP BY n.id_nganh
            ORDER BY n.is_active DESC, n.ten_nganh ASC
        `;
        const { rows } = await pool.query(query);
        return rows;
    },

    async create(tenNganh) {
        const query = `
            INSERT INTO NGANH (ten_nganh)
            VALUES ($1)
            RETURNING id_nganh, ten_nganh, is_active
        `;
        const { rows } = await pool.query(query, [tenNganh]);
        return rows[0];
    },

    async update(idNganh, tenNganh) {
        const query = `
            UPDATE NGANH
            SET ten_nganh = $2
            WHERE id_nganh = $1
            RETURNING id_nganh, ten_nganh, is_active
        `;
        const { rows } = await pool.query(query, [idNganh, tenNganh]);
        return rows[0];
    },

    async toggleActive(idNganh, isActive) {
        const query = `
            UPDATE NGANH
            SET is_active = $2
            WHERE id_nganh = $1
            RETURNING id_nganh, ten_nganh, is_active
        `;
        const { rows } = await pool.query(query, [idNganh, isActive]);
        return rows[0];
    }
};

module.exports = NganhModel;
