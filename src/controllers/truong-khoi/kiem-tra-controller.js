const { getTruongKhoiBaseData } = require('../../utils/base-data-helper');
const LopModel = require('../../models/truong-khoi/lop-model');
const KiemTraModel = require('../../models/truong-khoi/kiem-tra-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { logAction } = require('../../utils/logger');
const { broadcastBangDiemRefresh } = require('../../utils/bang-diem-realtime');
const XLSX = require('xlsx');
const { sendXlsx, toNumberCell } = require('../../utils/xlsx-export-helper');

const getId = value => {
    const id = Number.parseInt(value, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const parseExamDate = value => {
    if (typeof value !== 'string') return undefined;
    if (value === '') return null;
    const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
    if (!match) return undefined;
    const [, day, month, year] = match;
    const date = new Date(Number(year), Number(month) - 1, Number(day));
    if (date.getFullYear() !== Number(year)
        || date.getMonth() !== Number(month) - 1
        || date.getDate() !== Number(day)) return undefined;
    return `${year}-${month}-${day}`;
};

const broadcastExamUpdate = (req, yearId, classId, examNumber, studentId, score) => {
    const io = req.app.get('io');
    if (io) {
        io.to(`exam_${yearId}_${classId}_${examNumber}`).emit('exam_score_updated', {
            yearId,
            classId,
            examNumber,
            studentId: String(studentId),
            score: score === null ? '' : String(score),
            saved: score !== null
        });
    }
};

const sortByStudentName = (items = []) => [...items].sort((a, b) => {
    const nameA = (a.ten || '').trim().toLowerCase();
    const nameB = (b.ten || '').trim().toLowerCase();
    if (nameA !== nameB) return nameA.localeCompare(nameB, 'vi');

    const hoA = (a.ho_va_ten_lot || '').trim().toLowerCase();
    const hoB = (b.ho_va_ten_lot || '').trim().toLowerCase();
    return hoA.localeCompare(hoB, 'vi');
});

const normalizeScores = (scores = []) => {
    const students = new Map();
    const datesByGradeAndExam = new Map();
    scores.forEach(item => {
        if (item.id_khoi && item.stt_bai_ktra && item.ngay_kiem_tra) {
            const dateKey = `${item.id_khoi}:${item.stt_bai_ktra}`;
            if (!datesByGradeAndExam.has(dateKey)) datesByGradeAndExam.set(dateKey, new Set());
            datesByGradeAndExam.get(dateKey).add(item.ngay_kiem_tra);
        }
        const key = `${item.id_tn}:${item.id_lop}`;
        let student = students.get(key);
        if (!student) {
            student = {
                ...item,
                _fullName: [item.ten_thanh, item.ho_va_ten_lot, item.ten].filter(Boolean).join(' '),
                examScores: {},
                examDates: {}
            };
            students.set(key, student);
        }
        if (item.stt_bai_ktra !== null && item.stt_bai_ktra !== undefined) {
            student.examScores[item.stt_bai_ktra] = item.diem_so;
            if (item.ngay_kiem_tra) {
                student.examDates[item.stt_bai_ktra] = item.ngay_kiem_tra;
            }
        }
    });
    const normalized = [...students.values()];
    normalized.forEach(student => {
        datesByGradeAndExam.forEach((dates, dateKey) => {
            const [gradeId, examNumber] = dateKey.split(':');
            if (String(student.id_khoi) === gradeId && dates.size === 1
                && !student.examDates[examNumber]) {
                student.examDates[examNumber] = [...dates][0];
            }
        });
    });
    return sortByStudentName(normalized);
};

const KiemTraController = {
    async getPage(req, res) {
        try {
            const years = await LopModel.getAcademicYears(req.session.user.id_glv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            const allScores = selectedYearId
                ? await KiemTraModel.getPageData(req.session.user.id_glv, selectedYearId)
                : [];
            const examCount = selectedYearId
                ? await KiemTraModel.getExamCount(selectedYearId)
                : 0;
            const examNumbers = Array.from({ length: examCount }, (_, index) => index + 1);
            const classes = [...new Map(allScores.map(item => [
                item.id_lop,
                {
                    id_lop: item.id_lop,
                    id_khoi: item.id_khoi,
                    ten_lop: item.ten_lop,
                    ten_khoi: item.ten_khoi
                }
            ])).values()];
            return res.render('truong-khoi/kiem-tra', {
                ...getTruongKhoiBaseData(req, 'Điểm kiểm tra'),
                title: 'Quản lý kiểm tra',
                layout: 'layouts/truong-khoi-layout',
                selectedYearId,
                examNumbers,
                classes,
                hasData: allScores.length > 0,
                scores: normalizeScores(allScores)
            });
        } catch (error) {
            console.error('Lỗi tải trang kiểm tra:', error);
            return res.status(500).send('Lỗi server khi tải trang kiểm tra.');
        }
    },

    async saveScoreEntry(req, res) {
        const classId = getId(req.body.id_lop);
        const studentId = getId(req.body.id_tn);
        const examNumber = getId(req.body.bai_kiem_tra);
        const rawScore = String(req.body.diem_so ?? '').trim();
        const score = rawScore === '' ? null : Number(rawScore);
        if (!classId || !studentId || !examNumber
            || (score !== null && (!Number.isFinite(score) || score < 0 || score > 10))) {
            return res.status(400).json({
                success: false,
                message: 'Thông tin điểm kiểm tra không hợp lệ.'
            });
        }

        try {
            const years = await LopModel.getAcademicYears(req.session.user.id_glv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({ success: false, message: 'Không xác định được niên khóa hiện tại.' });
            }
            await KiemTraModel.saveScoreEntry(
                req.session.user.id_glv,
                selectedYearId,
                classId,
                studentId,
                examNumber,
                score
            );
            await logAction(
                req,
                `Cập nhật điểm kiểm tra (Học viên ID: ${studentId}, Lớp ID: ${classId}, Bài kiểm tra: ${examNumber}, Điểm: ${rawScore || 'Đã xóa'})`,
                'Thành công'
            );
            broadcastExamUpdate(req, selectedYearId, classId, examNumber, studentId, score);
            broadcastBangDiemRefresh(req, selectedYearId);
            return res.json({ success: true });
        } catch (error) {
            console.error('Lỗi lưu điểm kiểm tra trưởng khối:', error);
            const status = error.code === 'FORBIDDEN' ? 403
                : ['INVALID_EXAM', 'EXAM_DATE_REQUIRED'].includes(error.code) ? 400
                    : 500;
            return res.status(status).json({
                success: false,
                message: status === 500 ? 'Không thể lưu điểm kiểm tra.' : error.message
            });
        }
    },

    async updateExamDate(req, res) {
        const idTruongKhoi = req.session.user?.id_glv;
        const gradeId = getId(req.body.id_khoi);
        const examNumber = getId(req.body.bai_kiem_tra);
        const examDate = parseExamDate(req.body.ngay_kiem_tra);
        if (!gradeId || !examNumber || examDate === undefined) {
            return res.status(400).json({
                success: false,
                message: 'Nhập ngày kiểm tra hợp lệ theo định dạng dd/mm/yyyy.'
            });
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({
                    success: false,
                    message: 'Không xác định được niên khóa hiện tại.'
                });
            }
            const result = await KiemTraModel.updateExamDate(
                idTruongKhoi,
                selectedYearId,
                gradeId,
                examNumber,
                examDate
            );
            const io = req.app.get('io');
            if (io) {
                result.classIds.forEach(classId => {
                    io.to(`exam_${selectedYearId}_${classId}_${examNumber}`).emit('exam_date_updated', {
                        date: examDate || '',
                        gradeId,
                        examNumber
                    });
                });
            }
            broadcastBangDiemRefresh(req, selectedYearId);
            await logAction(
                req,
                `Cập nhật ngày kiểm tra thành công cho Khối ID: ${gradeId} (Bài kiểm tra số: ${examNumber}, Ngày: ${examDate || 'Không có'})`,
                'Thành công'
            );
            return res.json({ success: true, date: examDate || '' });
        } catch (error) {
            console.error('Lỗi cập nhật ngày kiểm tra trưởng khối:', error);
            const status = error.code === 'FORBIDDEN' ? 403
                : error.code === 'INVALID_EXAM' ? 400
                    : 500;
            const message = status === 500
                ? 'Không thể cập nhật ngày kiểm tra.'
                : error.message;
            await logAction(
                req,
                `Cập nhật ngày kiểm tra thất bại cho Khối ID: ${gradeId} (Bài kiểm tra số: ${examNumber}): ${message}`,
                'Thất bại'
            );
            return res.status(status).json({ success: false, message });
        }
    },

    async exportScores(req, res) {
        const selectedRows = req.body?.rows;
        if (!Array.isArray(selectedRows) || selectedRows.length > 2000) {
            return res.status(400).json({ error: 'Danh sách thiếu nhi cần xuất không hợp lệ.' });
        }

        const selectedKeys = new Set();
        for (const row of selectedRows) {
            const studentId = Number(row?.[0]);
            const classId = Number(row?.[1]);
            if (!Number.isSafeInteger(studentId) || studentId <= 0
                || !Number.isSafeInteger(classId) || classId <= 0) {
                return res.status(400).json({ error: 'Danh sách thiếu nhi cần xuất không hợp lệ.' });
            }
            selectedKeys.add(`${studentId}:${classId}`);
        }

        try {
            const years = await LopModel.getAcademicYears(req.session.user.id_glv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({ error: 'Không xác định được niên khóa hiện tại.' });
            }
            const [allScores, examCount] = await Promise.all([
                KiemTraModel.getPageData(req.session.user.id_glv, selectedYearId),
                KiemTraModel.getExamCount(selectedYearId)
            ]);
            const examNumbers = Array.from({ length: examCount }, (_, index) => index + 1);
            const selectedScores = normalizeScores(allScores)
                .filter(item => selectedKeys.has(`${item.id_tn}:${item.id_lop}`));
            const gradeNames = [...new Set(allScores
                .map(item => String(item.ten_khoi || '').trim())
                .filter(Boolean))];
            const rows = [
                ['STT', 'MSTN', 'Tên thánh', 'Họ và tên lót', 'Tên', 'Lớp', ...examNumbers.map(number => `Bài ${number}`)],
                ...selectedScores.map((item, index) => [
                    index + 1,
                    String(item.mstn || ''),
                    item.ten_thanh || '',
                    item.ho_va_ten_lot || '',
                    item.ten || '',
                    item.ten_lop || '',
                    ...examNumbers.map(number => toNumberCell(item.examScores[number]))
                ])
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Điểm kiểm tra');
            return sendXlsx(res, workbook, `diem-kiem-tra-${gradeNames.join('-') || 'truong-khoi'}`);
        } catch (error) {
            console.error('Lỗi xuất file điểm kiểm tra trưởng khối:', error);
            return res.status(500).json({ error: 'Không thể xuất file Excel điểm kiểm tra.' });
        }
    }
};

module.exports = KiemTraController;
