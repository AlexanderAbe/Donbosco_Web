const { getTruongKhoiBaseData } = require('../../utils/base-data-helper');
const LopModel = require('../../models/truong-khoi/lop-model');
const BangDiemModel = require('../../models/truong-khoi/bang-diem-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { getAcademicMonths } = require('../../utils/academic-months');
const communicationSlipController = require('../communication-slip-controller');
const XLSX = require('xlsx');
const { sendXlsx, toNumberCell } = require('../../utils/xlsx-export-helper');
const { createPersonalScorePdf } = require('../../utils/personal-score-pdf');

const getId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getRequestedStudents = value => {
    if (!Array.isArray(value) || !value.length) return null;

    const students = [];
    const seen = new Set();
    for (const student of value) {
        const id_tn = getId(student?.id_tn);
        const id_lop = getId(student?.id_lop);
        if (!id_tn || !id_lop) return null;
        const key = `${id_tn}:${id_lop}`;
        if (!seen.has(key)) {
            seen.add(key);
            students.push({ id_tn, id_lop });
        }
    }
    return students;
};

const BangDiemController = {
    async getPage(req, res) {
        const idTruongKhoi = getId(req.session.user?.id_glv);
        if (!idTruongKhoi) {
            return res.status(403).send('Không xác định được tài khoản trưởng khối.');
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const scores = selectedYearId
                ? await BangDiemModel.getRealtimeScores(idTruongKhoi, selectedYearId)
                : [];
            const academicYear = selectedYear?.nien_khoa || '';
            const academicMonths = /^\d{4}-\d{4}$/.test(academicYear)
                ? getAcademicMonths(academicYear)
                : [];
            const today = new Date();
            const defaultCommunicationMonth = academicMonths
                .filter(item => new Date(item.year, item.month - 1, 1) <= today)
                .at(-1)?.month || academicMonths[0]?.month || '';

            return res.render('truong-khoi/bang-diem', {
                ...getTruongKhoiBaseData(req, 'Bảng điểm thiếu nhi'),
                title: 'Bảng điểm thiếu nhi - Trưởng khối',
                selectedYearId,
                academicYear,
                scores,
                academicMonths,
                defaultCommunicationMonth,
                scoreRole: 'truong-khoi',
                scoreApiBase: '/truong-khoi/bang-diem',
                scoreCanUpdateResult: false
            });
        } catch (error) {
            console.error('Lỗi tải bảng điểm trưởng khối:', error);
            return res.status(500).send('Lỗi server khi tải bảng điểm.');
        }
    },

    async getRealtimeScores(req, res) {
        const idTruongKhoi = getId(req.session.user?.id_glv);
        const yearId = getId(req.query.yearId);
        if (!idTruongKhoi || !yearId) {
            return res.status(400).json({ error: 'Thông tin niên khóa không hợp lệ.' });
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            if (!years.some(year => Number(year.id_cau_hinh_nam_hoc) === yearId)) {
                return res.status(404).json({ error: 'Không tìm thấy niên khóa.' });
            }
            const scores = await BangDiemModel.getRealtimeScores(idTruongKhoi, yearId);
            return res.json({ scores });
        } catch (error) {
            console.error('Lỗi tải dữ liệu bảng điểm trưởng khối:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi tải dữ liệu bảng điểm.' });
        }
    },

    getCommunicationSlips: communicationSlipController.getTruongKhoiMonthlySlips,
    exportCommunicationSlipsPdf: communicationSlipController.getTruongKhoiMonthlySlipsPdf,

    async exportScores(req, res) {
        const idTruongKhoi = getId(req.session.user?.id_glv);
        if (!idTruongKhoi || req.body?.scope !== 'class') {
            return res.status(400).json({ error: 'Phạm vi xuất bảng điểm không hợp lệ.' });
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId || !selectedYear) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }

            const scores = await BangDiemModel.getRealtimeScores(idTruongKhoi, selectedYearId);
            const classIndexes = new Map();
            const rows = [
                ['STT', 'MSTN', 'Tên thánh', 'Họ và tên lót', 'Tên',
                    'Học tập', 'Chuyên cần', 'Kỷ luật', 'Điểm tổng', 'Tình trạng'],
                ...scores.map(student => {
                    const studentNumber = (classIndexes.get(student.id_lop) || 0) + 1;
                    classIndexes.set(student.id_lop, studentNumber);
                    return [
                        studentNumber,
                        String(student.mstn || ''),
                        student.ten_thanh || '',
                        student.ho_va_ten_lot || '',
                        student.ten || '',
                        toNumberCell(student.diem_hoc_tap),
                        toNumberCell(student.diem_chuyen_can),
                        toNumberCell(student.diem_ky_luat),
                        toNumberCell(student.diem_tong),
                        student.tinh_trang || ''
                    ];
                })
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Bảng điểm');
            const gradeNames = [...new Set(scores.map(student => student.ten_khoi).filter(Boolean))];
            return sendXlsx(
                res,
                workbook,
                `bang-diem-${gradeNames.join('-') || 'truong-khoi'}-${selectedYear.nien_khoa}`
            );
        } catch (error) {
            console.error('Lỗi xuất bảng điểm trưởng khối:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi xuất bảng điểm.' });
        }
    },

    async exportPersonalScoresPdf(req, res) {
        const idTruongKhoi = getId(req.session.user?.id_glv);
        const students = getRequestedStudents(req.body?.students);
        if (!idTruongKhoi || !students) {
            return res.status(400).json({ error: 'Vui lòng chọn ít nhất một thiếu nhi hợp lệ.' });
        }

        try {
            const years = await LopModel.getAcademicYears(idTruongKhoi);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId || !selectedYear) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }
            if (!/^(\d{4})-(\d{4})$/.test(selectedYear.nien_khoa || '')) {
                return res.status(400).json({ error: 'Niên khóa không đúng định dạng.' });
            }

            const histories = await BangDiemModel.getStudentScoreHistories(
                idTruongKhoi,
                selectedYearId,
                students
            );
            if (histories.length !== students.length) {
                return res.status(403).json({ error: 'Một số thiếu nhi không thuộc khối bạn phụ trách.' });
            }

            const pdf = await createPersonalScorePdf(histories, selectedYear.nien_khoa);
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="bang-diem-ca-nhan-${selectedYear.nien_khoa}.pdf"`
            );
            return res.send(pdf);
        } catch (error) {
            console.error('Lỗi xuất PDF bảng điểm cá nhân trưởng khối:', error);
            return res.status(500).json({ error: 'Không thể xuất PDF bảng điểm cá nhân.' });
        }
    }
};

module.exports = BangDiemController;
