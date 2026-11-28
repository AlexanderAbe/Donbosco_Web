const pool = require('../../../config/database');

const HolidayModel = {
    async getAll() {
        const { rows } = await pool.query(`
            SELECT id_ngay_nghi,
                   TO_CHAR(ngay_nghi, 'YYYY-MM-DD') AS ngay_nghi,
                   TO_CHAR(ngay_nghi, 'DD/MM/YYYY') AS ngay_nghi_hien_thi,
                   loai_buoi,
                   ly_do
            FROM ngay_nghi_diem_danh
            ORDER BY ngay_nghi DESC, loai_buoi NULLS FIRST, id_ngay_nghi DESC
        `);
        return rows;
    },

    async create({ date, sessionType, reason }) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            await client.query(
                "SELECT pg_advisory_xact_lock(hashtext('attendance-holiday:' || $1)::bigint)",
                [date]
            );

            const conflict = await client.query(`
                SELECT 1
                FROM ngay_nghi_diem_danh
                WHERE ngay_nghi = $1::date
                  AND (
                      loai_buoi IS NULL
                      OR $2::enum_loai_buoi IS NULL
                      OR loai_buoi = $2::enum_loai_buoi
                  )
                LIMIT 1
            `, [date, sessionType]);

            if (conflict.rows.length) {
                const error = new Error('Ngày nghỉ đã được khai báo trùng hoặc bao phủ buổi này.');
                error.code = 'HOLIDAY_CONFLICT';
                throw error;
            }

            const { rows } = await client.query(`
                INSERT INTO ngay_nghi_diem_danh (ngay_nghi, loai_buoi, ly_do)
                VALUES ($1::date, $2::enum_loai_buoi, $3)
                RETURNING id_ngay_nghi
            `, [date, sessionType, reason]);

            await client.query('COMMIT');
            return rows[0];
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async delete(id) {
        const { rowCount } = await pool.query(
            'DELETE FROM ngay_nghi_diem_danh WHERE id_ngay_nghi = $1',
            [id]
        );
        return rowCount > 0;
    }
};

module.exports = HolidayModel;
