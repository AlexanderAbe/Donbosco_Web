const pool = require('../../../config/database');
const { sortStudentsByName } = require('../../utils/student-sorter');
const LogModel = require('../admin/logs-model');

const KiemTraModel = {
    async getExamCount(yearId) {
        const { rows } = await pool.query(`
            SELECT COALESCE(so_luong_bai_ktra, 0)::int AS exam_count
            FROM CAU_HINH_NAM_HOC
            WHERE id_cau_hinh_nam_hoc = $1
        `, [yearId]);
        return rows[0]?.exam_count || 0;
    },

    async getExamStudents(idGlv, yearId, classId, examNumber) {
        const { rows } = await pool.query(`
            SELECT tn.id_tn, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
                   pl.trang_thai, dht.diem_so, dht.ngay_kiem_tra,
                   (dht.id_hoc_tap IS NOT NULL) AS da_luu
            FROM PHAN_CONG_GLV pc
            JOIN PHAN_LOP pl
                ON pl.id_lop = pc.id_lop
                AND pl.id_cau_hinh_nam_hoc = pc.id_cau_hinh_nam_hoc
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            LEFT JOIN DIEM_HOC_TAP dht
                ON dht.id_tn = pl.id_tn
                AND dht.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                AND dht.stt_bai_ktra = $4
            WHERE pc.id_glv = $1
              AND pc.id_cau_hinh_nam_hoc = $2
              AND pc.id_lop = $3
              AND pl.trang_thai = 'Đang học'
            ORDER BY tn.ten, tn.ho_va_ten_lot, tn.ten_thanh
        `, [idGlv, yearId, classId, examNumber]);
        return sortStudentsByName(rows);
    },

    async getExamDate(idGlv, yearId, classId, examNumber) {
        const assigned = await pool.query(`
            SELECT 1 FROM PHAN_CONG_GLV
            WHERE id_glv = $1 AND id_lop = $2 AND id_cau_hinh_nam_hoc = $3
        `, [idGlv, classId, yearId]);
        if (!assigned.rows.length) {
            const error = new Error('Bạn không có quyền xem ngày kiểm tra của lớp này.');
            error.code = 'FORBIDDEN';
            throw error;
        }

        const examCount = await this.getExamCount(yearId);
        if (examNumber > examCount) {
            const error = new Error('Bài kiểm tra không hợp lệ.');
            error.code = 'INVALID_EXAM';
            throw error;
        }

        const { rows } = await pool.query(`
            SELECT TO_CHAR(MIN(dht.ngay_kiem_tra), 'YYYY-MM-DD') AS ngay_kiem_tra
            FROM DIEM_HOC_TAP dht
            JOIN PHAN_LOP pl
                ON pl.id_tn = dht.id_tn
                AND pl.id_cau_hinh_nam_hoc = dht.id_cau_hinh_nam_hoc
            WHERE pl.id_lop = $1
              AND pl.id_cau_hinh_nam_hoc = $2
              AND dht.stt_bai_ktra = $3
        `, [classId, yearId, examNumber]);
        return rows[0]?.ngay_kiem_tra || '';
    },

    async updateExamDate(idGlv, yearId, classId, examNumber, examDate) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const assigned = await client.query(`
                SELECT 1 FROM PHAN_CONG_GLV
                WHERE id_glv = $1 AND id_lop = $2 AND id_cau_hinh_nam_hoc = $3
            `, [idGlv, classId, yearId]);
            if (!assigned.rows.length) {
                const error = new Error('Bạn không có quyền cập nhật ngày kiểm tra của lớp này.');
                error.code = 'FORBIDDEN';
                throw error;
            }

            const examCount = await this.getExamCount(yearId);
            if (examNumber > examCount) {
                const error = new Error('Bài kiểm tra không hợp lệ.');
                error.code = 'INVALID_EXAM';
                throw error;
            }

            const updated = await client.query(`
                UPDATE DIEM_HOC_TAP dht
                SET ngay_kiem_tra = $1::date
                FROM PHAN_LOP pl
                WHERE pl.id_tn = dht.id_tn
                  AND pl.id_cau_hinh_nam_hoc = dht.id_cau_hinh_nam_hoc
                  AND pl.id_lop = $2
                  AND pl.id_cau_hinh_nam_hoc = $3
                  AND dht.stt_bai_ktra = $4
            `, [examDate, classId, yearId, examNumber]);

            await client.query('COMMIT');
            return updated.rowCount;
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    },

    async getExamScoresForExport(idGlv, yearId, classId, fromExam, toExam) {
        const assigned = await pool.query(`
            SELECT lop.ten_lop
            FROM PHAN_CONG_GLV pc
            JOIN LOP_HOC lop ON lop.id_lop = pc.id_lop
            WHERE pc.id_glv = $1
              AND pc.id_cau_hinh_nam_hoc = $2
              AND pc.id_lop = $3
            LIMIT 1
        `, [idGlv, yearId, classId]);
        if (!assigned.rows.length) {
            const error = new Error('Bạn không có quyền xem điểm kiểm tra của lớp này.');
            error.code = 'FORBIDDEN';
            throw error;
        }

        const examCount = await this.getExamCount(yearId);
        if (fromExam < 1 || fromExam > toExam || toExam > examCount) {
            const error = new Error('Khoảng bài kiểm tra không hợp lệ.');
            error.code = 'INVALID_EXAM_RANGE';
            throw error;
        }

        const { rows } = await pool.query(`
            SELECT tn.id_tn, tn.mstn, tn.ten_thanh, tn.ho_va_ten_lot, tn.ten,
                   pl.trang_thai, dht.stt_bai_ktra, dht.diem_so,
                   TO_CHAR(dht.ngay_kiem_tra, 'YYYY-MM-DD') AS ngay_kiem_tra,
                   (dht.id_hoc_tap IS NOT NULL) AS da_luu
            FROM PHAN_LOP pl
            JOIN THIEU_NHI tn ON tn.id_tn = pl.id_tn
            LEFT JOIN DIEM_HOC_TAP dht
                ON dht.id_tn = pl.id_tn
                AND dht.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                AND dht.stt_bai_ktra BETWEEN $3 AND $4
            WHERE pl.id_lop = $1
              AND pl.id_cau_hinh_nam_hoc = $2
              AND pl.trang_thai = 'Đang học'
            ORDER BY tn.ten, tn.ho_va_ten_lot, tn.ten_thanh, dht.stt_bai_ktra
        `, [classId, yearId, fromExam, toExam]);

        const studentsById = new Map();
        for (const row of rows) {
            if (!studentsById.has(row.id_tn)) {
                studentsById.set(row.id_tn, {
                    id_tn: row.id_tn,
                    mstn: row.mstn,
                    ten_thanh: row.ten_thanh,
                    ho_va_ten_lot: row.ho_va_ten_lot,
                    ten: row.ten,
                    trang_thai: row.trang_thai,
                    scores: {}
                });
            }
            if (row.da_luu) {
                studentsById.get(row.id_tn).scores[row.stt_bai_ktra] = {
                    diem_so: row.diem_so,
                    ngay_kiem_tra: row.ngay_kiem_tra
                };
            }
        }

        return {
            className: assigned.rows[0].ten_lop,
            students: sortStudentsByName([...studentsById.values()])
        };
    },

    async saveExamScores(idGlv, yearId, classId, examNumber, scores, ngayKiemTra, fillMissing = true, auditLog = null) {
        const client = await pool.connect();
        try {
            await client.query('BEGIN');
            const assigned = await client.query(`
                SELECT 1 FROM PHAN_CONG_GLV
                WHERE id_glv = $1 AND id_lop = $2 AND id_cau_hinh_nam_hoc = $3
            `, [idGlv, classId, yearId]);
            if (!assigned.rows.length) {
                const error = new Error('Bạn không có quyền nhập điểm cho lớp này.');
                error.code = 'FORBIDDEN';
                throw error;
            }

            const examCount = await this.getExamCount(yearId);
            if (examNumber > examCount) throw new Error('Bài kiểm tra không hợp lệ.');
            
            const studentIds = await client.query(`
                SELECT id_tn FROM PHAN_LOP
                WHERE id_lop = $1 AND id_cau_hinh_nam_hoc = $2
            `, [classId, yearId]);
            const allowedIds = new Set(studentIds.rows.map(row => String(row.id_tn)));

            const validScores = [];
            const studentsToClear = [];
            for (const item of (fillMissing ? [] : scores)) {
                if (!allowedIds.has(String(item.id_tn))) continue;
                const rawScore = String(item.diem_so ?? '').trim();
                if (rawScore === '') {
                    studentsToClear.push(Number(item.id_tn));
                    continue;
                }
                const score = Number(rawScore);
                if (!Number.isFinite(score) || score < 0 || score > 10) {
                    throw new Error('Điểm phải nằm trong khoảng từ 0 đến 10.');
                }
                validScores.push({ id_tn: Number(item.id_tn), diem_so: score });
            }

            if (validScores.length) {
                // Xử lý giá trị ngày (nếu rỗng thì gán NULL)
                const parsedDate = ngayKiemTra ? ngayKiemTra : null;

                await client.query(`
                    INSERT INTO DIEM_HOC_TAP (stt_bai_ktra, diem_so, ngay_kiem_tra, id_tn, id_cau_hinh_nam_hoc)
                    SELECT $1, item.diem_so, $2::date, item.id_tn, $3
                    FROM jsonb_to_recordset($4::jsonb) AS item(id_tn integer, diem_so numeric)
                    ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, stt_bai_ktra)
                    DO UPDATE SET 
                        diem_so = EXCLUDED.diem_so,
                        ngay_kiem_tra = EXCLUDED.ngay_kiem_tra
                `, [examNumber, parsedDate, yearId, JSON.stringify(validScores)]);
            }
            const clearedScores = studentsToClear.length
                ? await client.query(`
                    DELETE FROM DIEM_HOC_TAP
                    WHERE id_tn = ANY($1::int[])
                      AND id_cau_hinh_nam_hoc = $2
                      AND stt_bai_ktra = $3
                `, [studentsToClear, yearId, examNumber])
                : { rowCount: 0 };
            if (fillMissing) {
                await client.query(`
                    INSERT INTO DIEM_HOC_TAP (stt_bai_ktra, diem_so, ngay_kiem_tra, id_tn, id_cau_hinh_nam_hoc)
                    SELECT $1, 0, $2::date, pl.id_tn, $3
                    FROM PHAN_LOP pl
                    WHERE pl.id_lop = $4
                      AND pl.id_cau_hinh_nam_hoc = $3
                      AND NOT EXISTS (
                          SELECT 1
                          FROM DIEM_HOC_TAP dht
                          WHERE dht.id_tn = pl.id_tn
                            AND dht.id_cau_hinh_nam_hoc = pl.id_cau_hinh_nam_hoc
                            AND dht.stt_bai_ktra = $1
                      )
                    ON CONFLICT (id_tn, id_cau_hinh_nam_hoc, stt_bai_ktra) DO NOTHING
                `, [examNumber, ngayKiemTra || null, yearId, classId]);
            }
            if (validScores.length || clearedScores.rowCount || fillMissing) {
                await client.query(`
                    UPDATE TONG_KET_NAM_HOC
                    SET tinh_trang = NULL
                    WHERE id_lop = $1 AND id_cau_hinh_nam_hoc = $2
                `, [classId, yearId]);
            }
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

module.exports = KiemTraModel;