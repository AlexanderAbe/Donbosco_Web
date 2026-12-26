const pool = require('../../../config/database');

const getReliefAmount = (tuition, percentage) => (
    Math.round(Number(tuition) * Number(percentage)) / 100
);

const reliefSelect = `
    SELECT
        r.id_mien_giam,
        r.id_tn,
        r.id_cau_hinh_nam_hoc,
        tn.ten_thanh,
        tn.ho_va_ten_lot,
        tn.ten,
        CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ten_thieu_nhi,
        tn.mstn,
        l.id_lop,
        l.ten_lop,
        k.ten_khoi,
        n.ten_nganh,
        r.ty_le_mien_giam,
        hp.so_tien_phai_dong,
        ROUND(hp.so_tien_phai_dong * r.ty_le_mien_giam / 100, 2) AS so_tien_ho_tro,
        hp.so_tien_phai_dong
            - ROUND(hp.so_tien_phai_dong * r.ty_le_mien_giam / 100, 2) AS so_tien_con_lai,
        r.trang_thai,
        r.ly_do,
        r.ghi_chu_noi_bo,
        TO_CHAR(r.tao_luc AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') AS tao_luc,
        TO_CHAR(r.cap_nhat_luc AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') AS cap_nhat_luc
    FROM public.bd_mien_giam_hoc_phi r
    JOIN public.thieu_nhi tn ON tn.id_tn = r.id_tn
    JOIN public.phan_lop pl
        ON pl.id_tn = r.id_tn
       AND pl.id_cau_hinh_nam_hoc = r.id_cau_hinh_nam_hoc
    JOIN public.lop_hoc l ON l.id_lop = pl.id_lop
    JOIN public.khoi k ON k.id_khoi = l.id_khoi
    LEFT JOIN public.nganh n ON n.id_nganh = k.id_nganh
    JOIN public.hoc_phi hp
        ON hp.id_tn = r.id_tn
       AND hp.id_cau_hinh_nam_hoc = r.id_cau_hinh_nam_hoc
`;

const withTransaction = async callback => {
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

const addHistory = (client, { reliefId, idTk, action, previousPercentage, percentage, previousStatus, status, note }) =>
    client.query(`
        INSERT INTO public.bd_mien_giam_hoc_phi_lich_su (
            id_mien_giam, id_tk, hanh_dong,
            ty_le_cu, ty_le_moi, trang_thai_cu, trang_thai_moi, ghi_chu
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
    `, [reliefId, idTk, action, previousPercentage, percentage, previousStatus, status, note || null]);

const getFeeForUpdate = async (client, studentId, yearId) => {
    const { rows } = await client.query(`
        SELECT hp.id_hoc_phi, hp.so_tien_phai_dong, hp.so_tien_mien_giam
        FROM public.hoc_phi hp
        JOIN public.phan_lop pl
            ON pl.id_tn = hp.id_tn
           AND pl.id_cau_hinh_nam_hoc = hp.id_cau_hinh_nam_hoc
           AND pl.trang_thai = 'Đang học'
        WHERE hp.id_tn = $1
          AND hp.id_cau_hinh_nam_hoc = $2
        FOR UPDATE OF hp
    `, [studentId, yearId]);
    return rows[0] || null;
};

const updateFeeRelief = async (client, feeId, amount) => {
    await client.query(`
        UPDATE public.hoc_phi
        SET so_tien_mien_giam = $2
        WHERE id_hoc_phi = $1
    `, [feeId, amount]);
};

const updateRecord = async (client, {
    reliefId, yearId, percentage, status, internalNote, idTk, note
}) => {
    const { rows } = await client.query(`
        SELECT r.*, hp.id_hoc_phi, hp.so_tien_phai_dong, hp.so_tien_mien_giam
        FROM public.bd_mien_giam_hoc_phi r
        JOIN public.hoc_phi hp
            ON hp.id_tn = r.id_tn
           AND hp.id_cau_hinh_nam_hoc = r.id_cau_hinh_nam_hoc
        WHERE r.id_mien_giam = $1
          AND r.id_cau_hinh_nam_hoc = $2
        FOR UPDATE OF r, hp
    `, [reliefId, yearId]);
    const current = rows[0];
    if (!current) {
        const error = new Error('Không tìm thấy hồ sơ miễn giảm.');
        error.code = 'NOT_FOUND';
        throw error;
    }

    const nextPercentage = percentage ?? current.ty_le_mien_giam;
    const nextStatus = status ?? current.trang_thai;
    let originalDiscount = current.so_tien_mien_giam_goc;

    if (current.trang_thai !== 'Đã duyệt' && nextStatus === 'Đã duyệt') {
        originalDiscount = current.so_tien_mien_giam;
        await client.query(`
            UPDATE public.bd_mien_giam_hoc_phi
            SET so_tien_mien_giam_goc = $2
            WHERE id_mien_giam = $1
        `, [reliefId, originalDiscount]);
        await updateFeeRelief(
            client,
            current.id_hoc_phi,
            getReliefAmount(current.so_tien_phai_dong, nextPercentage)
        );
    } else if (current.trang_thai === 'Đã duyệt' && nextStatus !== 'Đã duyệt') {
        await updateFeeRelief(client, current.id_hoc_phi, Number(originalDiscount) || 0);
        originalDiscount = null;
    } else if (nextStatus === 'Đã duyệt' && Number(nextPercentage) !== Number(current.ty_le_mien_giam)) {
        await updateFeeRelief(
            client,
            current.id_hoc_phi,
            getReliefAmount(current.so_tien_phai_dong, nextPercentage)
        );
    }

    await client.query(`
        UPDATE public.bd_mien_giam_hoc_phi
        SET ty_le_mien_giam = $2,
            trang_thai = $3,
            ghi_chu_noi_bo = $4,
            so_tien_mien_giam_goc = $5,
            cap_nhat_boi = $6,
            cap_nhat_luc = NOW()
        WHERE id_mien_giam = $1
    `, [
        reliefId,
        nextPercentage,
        nextStatus,
        internalNote === undefined ? current.ghi_chu_noi_bo : (internalNote || null),
        originalDiscount,
        idTk
    ]);

    if (
        Number(nextPercentage) !== Number(current.ty_le_mien_giam)
        || nextStatus !== current.trang_thai
        || (internalNote !== undefined && internalNote !== current.ghi_chu_noi_bo)
    ) {
        await addHistory(client, {
            reliefId, idTk, action: note || 'Cập nhật hồ sơ',
            previousPercentage: current.ty_le_mien_giam,
            percentage: nextPercentage,
            previousStatus: current.trang_thai,
            status: nextStatus,
            note: note || null
        });
    }
};

const createRecords = async ({
    yearId, studentIds, percentage, status, reason, internalNote, idTk
}) => withTransaction(async client => {
    const reliefIds = [];
    for (const studentId of [...studentIds].sort((first, second) => first - second)) {
        const fee = await getFeeForUpdate(client, studentId, yearId);
        if (!fee) {
            const error = new Error(`Thiếu nhi ID ${studentId} không có khoản học phí đang hoạt động trong niên khóa này.`);
            error.code = 'NOT_FOUND';
            throw error;
        }

        const { rows } = await client.query(`
            INSERT INTO public.bd_mien_giam_hoc_phi (
                id_tn, id_cau_hinh_nam_hoc, ty_le_mien_giam,
                trang_thai, ly_do, ghi_chu_noi_bo, so_tien_mien_giam_goc,
                tao_boi, cap_nhat_boi
            )
            VALUES ($1, $2, $3, $4, $5, $6, NULL, $7, $7)
            RETURNING id_mien_giam
        `, [studentId, yearId, percentage, status, reason, internalNote || null, idTk]);
        const reliefId = rows[0].id_mien_giam;

        if (status === 'Đã duyệt') {
            await client.query(`
                UPDATE public.bd_mien_giam_hoc_phi
                SET so_tien_mien_giam_goc = $2
                WHERE id_mien_giam = $1
            `, [reliefId, fee.so_tien_mien_giam]);
            await updateFeeRelief(client, fee.id_hoc_phi, getReliefAmount(fee.so_tien_phai_dong, percentage));
        }

        await addHistory(client, {
            reliefId, idTk, action: 'Tạo hồ sơ',
            previousPercentage: null, percentage,
            previousStatus: null, status,
            note: reason
        });
        reliefIds.push(reliefId);
    }
    return reliefIds;
});

const MienGiamHocPhiModel = {
    async getAcademicYears() {
        const { rows } = await pool.query(`
            SELECT id_cau_hinh_nam_hoc, nien_khoa, muc_hoc_phi
            FROM public.cau_hinh_nam_hoc
            ORDER BY nien_khoa DESC
        `);
        return rows;
    },

    async getRecords(yearId) {
        const { rows } = await pool.query(`
            ${reliefSelect}
            WHERE r.id_cau_hinh_nam_hoc = $1
            ORDER BY
                CASE r.trang_thai WHEN 'Chờ duyệt' THEN 0 ELSE 1 END,
                r.cap_nhat_luc DESC,
                tn.ten,
                tn.ho_va_ten_lot
        `, [yearId]);
        return rows;
    },

    async getEligibleStudents(yearId) {
        const { rows } = await pool.query(`
            SELECT
                tn.id_tn,
                tn.ten_thanh,
                CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ten_thieu_nhi,
                tn.mstn,
                l.id_lop,
                l.ten_lop,
                k.ten_khoi,
                n.ten_nganh,
                hp.so_tien_phai_dong
            FROM public.phan_lop pl
            JOIN public.thieu_nhi tn ON tn.id_tn = pl.id_tn
            JOIN public.lop_hoc l ON l.id_lop = pl.id_lop
            JOIN public.khoi k ON k.id_khoi = l.id_khoi
            LEFT JOIN public.nganh n ON n.id_nganh = k.id_nganh
            JOIN public.hoc_phi hp
                ON hp.id_tn = pl.id_tn
               AND hp.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
            WHERE pl.id_cau_hinh_nam_hoc = $1
              AND pl.trang_thai = 'Đang học'
              AND NOT EXISTS (
                  SELECT 1
                  FROM public.bd_mien_giam_hoc_phi r
                  WHERE r.id_tn = pl.id_tn
                    AND r.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
              )
            ORDER BY k.stt, l.ten_lop, tn.ten, tn.ho_va_ten_lot
        `, [yearId]);
        return rows;
    },

    async getDetails(reliefId) {
        const { rows } = await pool.query(`
            ${reliefSelect}
            WHERE r.id_mien_giam = $1
        `, [reliefId]);
        const record = rows[0];
        if (!record) return null;

        const [guardians, siblings, history] = await Promise.all([
            pool.query(`
                SELECT ten_ph, moi_quan_he, sdt
                FROM public.phu_huynh
                WHERE id_tn = $1
                ORDER BY id_phu_huynh
            `, [record.id_tn]),
            pool.query(`
                SELECT DISTINCT
                    tn.id_tn,
                    tn.mstn,
                    CONCAT_WS(' ', tn.ten_thanh, tn.ho_va_ten_lot, tn.ten) AS ten_thieu_nhi,
                    l.ten_lop,
                    k.ten_khoi
                FROM public.phu_huynh ph
                JOIN public.phu_huynh sibling_ph
                    ON NULLIF(BTRIM(sibling_ph.ten_ph), '') = NULLIF(BTRIM(ph.ten_ph), '')
                   AND sibling_ph.moi_quan_he = ph.moi_quan_he
                   AND NULLIF(BTRIM(sibling_ph.sdt), '') = NULLIF(BTRIM(ph.sdt), '')
                   AND NULLIF(BTRIM(ph.ten_ph), '') IS NOT NULL
                   AND ph.moi_quan_he IS NOT NULL
                   AND NULLIF(BTRIM(ph.sdt), '') IS NOT NULL
                   AND sibling_ph.id_tn <> ph.id_tn
                JOIN public.thieu_nhi tn ON tn.id_tn = sibling_ph.id_tn
                LEFT JOIN public.phan_lop pl
                    ON pl.id_tn = tn.id_tn
                   AND pl.id_cau_hinh_nam_hoc = $2
                LEFT JOIN public.lop_hoc l ON l.id_lop = pl.id_lop
                LEFT JOIN public.khoi k ON k.id_khoi = l.id_khoi
                WHERE ph.id_tn = $1
                ORDER BY ten_thieu_nhi
            `, [record.id_tn, record.id_cau_hinh_nam_hoc]),
            pool.query(`
                SELECT
                    h.hanh_dong,
                    h.ty_le_cu,
                    h.ty_le_moi,
                    h.trang_thai_cu,
                    h.trang_thai_moi,
                    h.ghi_chu,
                    TO_CHAR(h.tao_luc AT TIME ZONE 'Asia/Ho_Chi_Minh', 'DD/MM/YYYY HH24:MI') AS tao_luc,
                    COALESCE(
                        NULLIF(TRIM(CONCAT_WS(' ', g.ten_thanh, g.ho_va_ten_lot, g.ten)), ''),
                        'Ban Điều Hành'
                    ) AS nguoi_thuc_hien
                FROM public.bd_mien_giam_hoc_phi_lich_su h
                LEFT JOIN public.tai_khoan tk ON tk.id_tk = h.id_tk
                LEFT JOIN public.glv g ON g.id_glv = tk.id_glv
                WHERE h.id_mien_giam = $1
                ORDER BY h.tao_luc DESC, h.id_lich_su DESC
            `, [reliefId])
        ]);

        return {
            record,
            guardians: guardians.rows,
            siblings: siblings.rows,
            history: history.rows
        };
    },

    async create({ yearId, studentId, percentage, status, reason, internalNote, idTk }) {
        const [reliefId] = await createRecords({
            yearId,
            studentIds: [studentId],
            percentage,
            status,
            reason,
            internalNote,
            idTk
        });
        return reliefId;
    },

    async createBulk({ yearId, studentIds, percentage, status, reason, internalNote, idTk }) {
        return createRecords({
            yearId,
            studentIds,
            percentage,
            status,
            reason,
            internalNote,
            idTk
        });
    },

    async update({ reliefId, yearId, percentage, status, internalNote, idTk, note }) {
        return withTransaction(client => updateRecord(client, {
            reliefId, yearId, percentage, status, internalNote, idTk, note
        }));
    },

    async updateBulk({ yearId, reliefIds, percentage, status, idTk }) {
        return withTransaction(async client => {
            const { rows } = await client.query(`
                SELECT r.id_mien_giam
                FROM public.bd_mien_giam_hoc_phi r
                WHERE r.id_cau_hinh_nam_hoc = $1
                  AND r.id_mien_giam = ANY($2::int[])
                ORDER BY r.id_mien_giam
                FOR UPDATE
            `, [yearId, reliefIds]);
            if (rows.length !== reliefIds.length) {
                const error = new Error('Một hoặc nhiều hồ sơ không thuộc niên khóa đang chọn.');
                error.code = 'NOT_FOUND';
                throw error;
            }

            for (const { id_mien_giam: reliefId } of rows) {
                await updateRecord(client, {
                    reliefId,
                    yearId,
                    percentage,
                    status,
                    idTk,
                    note: status ? `Cập nhật hàng loạt: ${status}` : 'Điều chỉnh mức miễn giảm hàng loạt'
                });
            }
        });
    }
};

module.exports = MienGiamHocPhiModel;
