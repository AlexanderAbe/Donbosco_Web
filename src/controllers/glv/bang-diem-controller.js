const BaseGlvModel = require('../../models/glv/base-glv-model');
const BangDiemModel = require('../../models/glv/bang-diem-model');
const { logAction } = require('../../utils/logger');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { compareStudentNames } = require('../../utils/student-sorter');
const { getAcademicMonths } = require('../../utils/academic-months');
const communicationSlipController = require('../communication-slip-controller');
const XLSX = require('xlsx');
const { sendXlsx, toNumberCell } = require('../../utils/xlsx-export-helper');
const { createPersonalScorePdf } = require('../../utils/personal-score-pdf');

const getId = value => {
    const id = Number.parseInt(value, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const getRequestedStudents = value => {
    if (!Array.isArray(value) || !value.length) return null;
    const students = new Map();
    for (const student of value) {
        const id_tn = getId(student?.id_tn);
        const id_lop = getId(student?.id_lop);
        if (!id_tn || !id_lop) return null;
        students.set(`${id_tn}:${id_lop}`, { id_tn, id_lop });
    }
    return [...students.values()];
};

const sortScores = scores => {
    const classOrder = new Map();
    for (const score of scores) {
        if (!classOrder.has(score.id_lop)) classOrder.set(score.id_lop, classOrder.size);
    }
    scores.sort((a, b) => (
        classOrder.get(a.id_lop) - classOrder.get(b.id_lop)
        || compareStudentNames(a, b)
    ));
    return scores;
};

const getBangDiemRoom = (yearId) => `bang_diem_${yearId}`;

const BangDiemController = {
    async getBangDiem(req, res) {
        try {
            const idGlv = req.session.user.id_glv;
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const scores = sortScores(selectedYearId
                ? await BangDiemModel.getRealtimeScores(idGlv, selectedYearId)
                : []);
            const academicYear = selectedYear?.nien_khoa || '';
            const academicMonths = /^\d{4}-\d{4}$/.test(academicYear)
                ? getAcademicMonths(academicYear)
                : [];
            const today = new Date();
            const defaultCommunicationMonth = academicMonths
                .filter(item => new Date(item.year, item.month - 1, 1) <= today)
                .at(-1)?.month || academicMonths[0]?.month || '';

            return res.render('glv/bang-diem', {
                title: 'Bảng điểm thiếu nhi',
                selectedYearId,
                academicYear,
                scores,
                academicMonths,
                defaultCommunicationMonth
            });
        } catch (error) {
            console.error('Lỗi tải bảng điểm GLV:', error);
            return res.status(500).send('Lỗi server khi tải bảng điểm.');
        }
    },

    async getRealtimeScores(req, res) {
        const idGlv = req.session.user?.id_glv;
        const yearId = getId(req.query.yearId);
        if (!yearId) {
            return res.status(400).json({ error: 'Niên khóa không hợp lệ.' });
        }

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            if (!years.some(year => year.id_cau_hinh_nam_hoc === yearId)) {
                return res.status(404).json({ error: 'Không tìm thấy niên khóa.' });
            }
            const scores = sortScores(await BangDiemModel.getRealtimeScores(idGlv, yearId));
            return res.json({ scores });
        } catch (error) {
            console.error('Lỗi tải dữ liệu bảng điểm GLV:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi tải dữ liệu bảng điểm.' });
        }
    },

    getCommunicationSlips: communicationSlipController.getGlvMonthlySlips,
    exportCommunicationSlipsPdf: communicationSlipController.getGlvMonthlySlipsPdf,

    async exportScores(req, res) {
        const idGlv = req.session.user?.id_glv;
        if (!idGlv || req.body?.scope !== 'class') {
            return res.status(400).json({ error: 'Phạm vi xuất bảng điểm không hợp lệ.' });
        }

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }
            const workbook = XLSX.utils.book_new();
            const scores = sortScores(await BangDiemModel.getRealtimeScores(idGlv, selectedYearId));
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
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Bảng điểm');
            const className = scores[0]?.ten_lop;
            return sendXlsx(
                res,
                workbook,
                `bang-diem-${className ? `${className}-` : ''}${selectedYear.nien_khoa}`
            );
        } catch (error) {
            console.error('Lỗi xuất file bảng điểm GLV:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi xuất file bảng điểm.' });
        }
    },

    async exportPersonalScoresPdf(req, res) {
        const idGlv = req.session.user?.id_glv;
        const students = getRequestedStudents(req.body?.students);
        if (!idGlv || !students) {
            return res.status(400).json({ error: 'Vui lòng chọn ít nhất một thiếu nhi hợp lệ.' });
        }

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId || !selectedYear) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }
            if (!/^(\d{4})-(\d{4})$/.test(selectedYear.nien_khoa || '')) {
                return res.status(400).json({ error: 'Niên khóa không đúng định dạng.' });
            }

            const histories = await BangDiemModel.getStudentScoreHistories(
                idGlv,
                selectedYearId,
                students
            );
            if (histories.length !== students.length) {
                return res.status(403).json({ error: 'Một số thiếu nhi không thuộc lớp bạn được phân công.' });
            }

            const pdf = await createPersonalScorePdf(histories, selectedYear.nien_khoa);
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader(
                'Content-Disposition',
                `attachment; filename="bang-diem-ca-nhan-${selectedYear.nien_khoa}.pdf"`
            );
            return res.send(pdf);
        } catch (error) {
            console.error('Lỗi xuất PDF bảng điểm cá nhân GLV:', error);
            return res.status(500).json({ error: 'Không thể xuất PDF bảng điểm cá nhân.' });
        }
    },

    async updateResult(req, res) {
        const idGlv = req.session.user?.id_glv;
        const idTn = getId(req.params.id);
        const yearId = getId(req.body.yearId);
        const result = req.body.ket_qua;

        if (!idTn || !yearId) {
            await logAction(req, `Cập nhật kết quả tổng kết thất bại: Thông tin thiếu nhi hoặc niên khóa không hợp lệ (ID TN: ${req.params.id})`, 'Thất bại');
            return res.status(400).json({ error: 'Thông tin thiếu nhi không hợp lệ.' });
        }

        try {
            const updated = await BangDiemModel.updateResult(
                idGlv,
                idTn,
                yearId,
                result
            );

            // --- BỔ SUNG PHÁT SÓNG WEBSOCKET REAL-TIME ---
            const io = req.app.get('io');
            if (io) {
                io.to(getBangDiemRoom(yearId)).emit('bang_diem_result_updated', {
                    idTn,
                    yearId,
                    result,
                    updatedData: updated // Truyền thêm dữ liệu trả về nếu cần thiết
                });
            }

            await logAction(req, `Cập nhật kết quả tổng kết thành công cho Thiếu nhi ID: ${idTn} (Niên khóa ID: ${yearId}, Kết quả: ${result})`, 'Thành công');
            return res.json({ success: true, ...updated });
        } catch (error) {
            console.error('Lỗi cập nhật kết quả tổng kết GLV:', error);
            const status = error.code === 'FORBIDDEN' ? 403 : 400;
            const errMessage = error.message || 'Không thể cập nhật kết quả.';

            await logAction(req, `Cập nhật kết quả tổng kết thất bại cho Thiếu nhi ID: ${idTn}: ${errMessage}`, 'Thất bại');
            return res.status(status).json({ error: errMessage });
        }
    }
};

module.exports = BangDiemController;