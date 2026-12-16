const { getTruongKhoiBaseData } = require('../../utils/base-data-helper');
const LopModel = require('../../models/truong-khoi/lop-model');
const KyLuatModel = require('../../models/truong-khoi/ky-luat-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const XLSX = require('xlsx');
const { sendXlsx, toNumberCell } = require('../../utils/xlsx-export-helper');
const { logAction } = require('../../utils/logger');
const { broadcastBangDiemRefresh } = require('../../utils/bang-diem-realtime');
const { getAcademicMonths } = require('../../utils/academic-months');

const getId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const sortByStudentName = (items = []) => [...items].sort((a, b) => {
    const nameA = (a.ten || '').trim().toLowerCase();
    const nameB = (b.ten || '').trim().toLowerCase();
    if (nameA !== nameB) return nameA.localeCompare(nameB, 'vi');

    const hoA = (a.ho_va_ten_lot || '').trim().toLowerCase();
    const hoB = (b.ho_va_ten_lot || '').trim().toLowerCase();
    const hoComparison = hoA.localeCompare(hoB, 'vi');
    if (hoComparison !== 0) return hoComparison;

    return (a.ten_thanh || '').trim().toLowerCase()
        .localeCompare((b.ten_thanh || '').trim().toLowerCase(), 'vi');
});

const normalizeDiscipline = (discipline = []) => {
    const students = new Map();
    discipline.forEach(item => {
        const key = `${item.id_tn}:${item.id_lop}`;
        let student = students.get(key);
        if (!student) {
            student = {
                ...item,
                _fullName: [item.ten_thanh, item.ho_va_ten_lot, item.ten].filter(Boolean).join(' '),
                disciplineScores: {}
            };
            students.set(key, student);
        }
        student.disciplineScores[item.thang] = item.diem;
    });
    return sortByStudentName([...students.values()]);
};

const getAverageScore = (student, months) => {
    const scores = months
        .map(({ month }) => student.disciplineScores[month])
        .filter(score => score !== undefined && score !== null && score !== '')
        .map(Number)
        .filter(score => Number.isFinite(score) && score >= 0 && score <= 10);
    return scores.length
        ? scores.reduce((total, score) => total + score, 0) / scores.length
        : null;
};

const KyLuatController = {
    async getPage(req, res) {
        try {
            const years = await LopModel.getAcademicYears(req.session.user.id_glv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const allDiscipline = selectedYearId
                ? await KyLuatModel.getPageData(req.session.user.id_glv, selectedYearId)
                : [];
            const months = selectedYear ? getAcademicMonths(selectedYear.nien_khoa) : [];
            const classes = [...new Map(allDiscipline.map(item => [
                item.id_lop,
                { id_lop: item.id_lop, ten_lop: item.ten_lop }
            ])).values()];
            return res.render('truong-khoi/ky-luat', {
                ...getTruongKhoiBaseData(req, 'Điểm kỷ luật'),
                title: 'Điểm kỷ luật',
                layout: 'layouts/truong-khoi-layout',
                selectedYearId,
                months,
                classes,
                hasData: allDiscipline.length > 0,
                discipline: normalizeDiscipline(allDiscipline)
            });
        } catch (error) {
            console.error('Lỗi tải trang kỷ luật:', error);
            return res.status(500).send('Lỗi server khi tải trang kỷ luật.');
        }
    },

    async saveScoreEntry(req, res) {
        const idTruongKhoi = req.session.user?.id_glv;
        const classId = getId(req.body.id_lop);
        const studentId = getId(req.body.id_tn);
        const month = getId(req.body.thang);
        const rawScore = String(req.body.diem ?? '').trim();
        const score = rawScore === '' ? null : Number(rawScore);

        if (!classId || !studentId || !month || month > 12
            || (score !== null && (!Number.isFinite(score) || score < 0 || score > 10))) {
            return res.status(400).json({
                success: false,
                message: 'Thông tin điểm kỷ luật không hợp lệ.'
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

            await KyLuatModel.saveDisciplineScores(
                idTruongKhoi,
                selectedYearId,
                classId,
                month,
                [{ id_tn: studentId, diem: rawScore }],
                false,
                {
                    id_tk: req.session.user?.id_tk,
                    action: `Cập nhật điểm kỷ luật trưởng khối (Học viên ID: ${studentId}, Lớp ID: ${classId}, Tháng: ${month}, Điểm: ${rawScore || 'Đã xóa'})`,
                    status: 'Thành công'
                },
                'truong-khoi'
            );

            const io = req.app.get('io');
            const update = {
                yearId: selectedYearId,
                studentId,
                classId,
                month,
                newScore: rawScore
            };
            io?.to(`class_${classId}_month_${month}`).emit('discipline_score_updated', update);
            io?.to(`discipline_${selectedYearId}_${classId}_${month}`).emit('discipline_score_updated_scoped', update);
            broadcastBangDiemRefresh(req, selectedYearId);
            return res.json({ success: true });
        } catch (error) {
            console.error('Lỗi lưu điểm kỷ luật trưởng khối:', error);
            await logAction(
                req,
                `Cập nhật điểm kỷ luật trưởng khối thất bại (Học viên ID: ${studentId}, Lớp ID: ${classId}, Tháng: ${month}): ${error.message || 'Không thể lưu điểm kỷ luật.'}`,
                'Thất bại'
            );
            const status = error.code === 'FORBIDDEN' ? 403
                : error.code === 'DISCIPLINE_ABSENCE'
                    || error.message === 'Điểm kỷ luật phải nằm trong khoảng từ 0 đến 10.' ? 400
                    : 500;
            return res.status(status).json({
                success: false,
                message: status === 500 ? 'Không thể lưu điểm kỷ luật.' : error.message
            });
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
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId || !selectedYear) {
                return res.status(400).json({ error: 'Không xác định được niên khóa hiện tại.' });
            }

            const allDiscipline = await KyLuatModel.getPageData(req.session.user.id_glv, selectedYearId);
            const months = getAcademicMonths(selectedYear.nien_khoa);
            const selectedDiscipline = normalizeDiscipline(allDiscipline)
                .filter(item => selectedKeys.has(`${item.id_tn}:${item.id_lop}`));
            const gradeNames = [...new Set(selectedDiscipline
                .map(item => String(item.ten_khoi || '').trim())
                .filter(Boolean))];
            const rows = [
                ['STT', 'MSTN', 'Tên thánh', 'Họ và tên lót', 'Tên', 'Lớp',
                    ...months.map(({ month, year }) => `Tháng ${month} - ${year}`), 'Điểm trung bình'],
                ...selectedDiscipline.map((item, index) => {
                    const average = getAverageScore(item, months);
                    return [
                        index + 1,
                        String(item.mstn || ''),
                        item.ten_thanh || '',
                        item.ho_va_ten_lot || '',
                        item.ten || '',
                        item.ten_lop || '',
                        ...months.map(({ month }) => toNumberCell(item.disciplineScores[month])),
                        average === null ? '' : toNumberCell(average.toFixed(2))
                    ];
                })
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Điểm kỷ luật');
            return sendXlsx(res, workbook, `diem-ky-luat-${gradeNames.join('-') || 'truong-khoi'}`);
        } catch (error) {
            console.error('Lỗi xuất file điểm kỷ luật trưởng khối:', error);
            return res.status(500).json({ error: 'Không thể xuất file Excel điểm kỷ luật.' });
        }
    }
};

module.exports = KyLuatController;
