const BaseGlvModel = require('../../models/glv/base-glv-model');
const BangDiemModel = require('../../models/glv/bang-diem-model');
const { logAction } = require('../../utils/logger');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { compareStudentNames } = require('../../utils/student-sorter');
const XLSX = require('xlsx');
const { sendXlsx, toNumberCell } = require('../../utils/xlsx-export-helper');

const getId = value => {
    const id = Number.parseInt(value, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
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

            return res.render('glv/bang-diem', {
                title: 'Bảng điểm thiếu nhi',
                selectedYearId,
                academicYear: selectedYear?.nien_khoa || '',
                scores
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

    async getStudentPrintHistories(req, res) {
        const idGlv = req.session.user?.id_glv;
        const requestedStudents = req.body?.students;
        if (
            !Array.isArray(requestedStudents)
            || !requestedStudents.length
            || requestedStudents.some(student =>
                !student || !getId(student.id_tn) || !getId(student.id_lop)
            )
        ) {
            return res.status(400).json({ error: 'Vui lòng chọn ít nhất một thiếu nhi hợp lệ.' });
        }

        const students = [...new Map(requestedStudents.map(student => {
            const id_tn = getId(student.id_tn);
            const id_lop = getId(student.id_lop);
            return [`${id_tn}:${id_lop}`, { id_tn, id_lop }];
        })).values()];

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }

            const histories = await BangDiemModel.getStudentPrintHistories(
                idGlv,
                selectedYearId,
                students
            );
            if (histories.length !== students.length) {
                return res.status(403).json({ error: 'Một số thiếu nhi không thuộc lớp bạn được phân công.' });
            }
            return res.json({ students: histories });
        } catch (error) {
            console.error('Lỗi tải lịch sử in bảng điểm cá nhân GLV:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi tải lịch sử bảng điểm cá nhân.' });
        }
    },

    async exportScores(req, res) {
        const idGlv = req.session.user?.id_glv;
        const scope = req.body?.scope;
        if (scope !== 'class' && scope !== 'students') {
            return res.status(400).json({ error: 'Phạm vi xuất bảng điểm không hợp lệ.' });
        }

        let students = [];
        if (scope === 'students') {
            const requestedStudents = req.body?.students;
            if (
                !Array.isArray(requestedStudents)
                || !requestedStudents.length
                || requestedStudents.some(student =>
                    !student || !getId(student.id_tn) || !getId(student.id_lop)
                )
            ) {
                return res.status(400).json({ error: 'Vui lòng chọn ít nhất một thiếu nhi hợp lệ.' });
            }
            students = [...new Map(requestedStudents.map(student => {
                const id_tn = getId(student.id_tn);
                const id_lop = getId(student.id_lop);
                return [`${id_tn}:${id_lop}`, { id_tn, id_lop }];
            })).values()];
        }

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            if (!selectedYearId) {
                return res.status(400).json({ error: 'Không tìm thấy niên khóa hiện tại.' });
            }
            const academicYear = /^(\d{4})-(\d{4})$/.exec(selectedYear?.nien_khoa || '');
            if (scope === 'students' && !academicYear) {
                return res.status(400).json({ error: 'Niên khóa không đúng định dạng.' });
            }

            const workbook = XLSX.utils.book_new();
            if (scope === 'class') {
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
            }

            const histories = await BangDiemModel.getStudentPrintHistories(
                idGlv,
                selectedYearId,
                students
            );
            if (histories.length !== students.length) {
                return res.status(403).json({ error: 'Một số thiếu nhi không thuộc lớp bạn được phân công.' });
            }

            const fullName = student =>
                [student.ten_thanh, student.ho_va_ten_lot, student.ten].filter(Boolean).join(' ');
            const personalSummary = [
                ['MSTN', 'Tên thánh', 'Họ và tên lót', 'Tên', 'Lớp', 'Khối',
                    'Học tập', 'Chuyên cần', 'Kỷ luật', 'Điểm tổng'],
                ...histories.map(student => [
                    String(student.mstn || ''),
                    student.ten_thanh || '',
                    student.ho_va_ten_lot || '',
                    student.ten || '',
                    student.ten_lop || '',
                    student.ten_khoi || '',
                    toNumberCell(student.diem_hoc_tap),
                    toNumberCell(student.diem_chuyen_can),
                    toNumberCell(student.diem_ky_luat),
                    toNumberCell(student.diem_tong)
                ])
            ];
            const personalSummarySheet = XLSX.utils.aoa_to_sheet(personalSummary);
            personalSummarySheet['!cols'] = [
                { wch: 18 }, { wch: 12 }, { wch: 15 }, { wch: 10 }, { wch: 14 },
                { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }
            ];
            XLSX.utils.book_append_sheet(
                workbook,
                personalSummarySheet,
                'Tổng hợp'
            );

            const formatDate = value => {
                if (!value) return '';
                const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
                return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
            };
            const learningRows = [
                ['MSTN', 'Thiếu nhi', 'Lớp', 'Bài kiểm tra', 'Ngày kiểm tra', 'Điểm'],
                ...histories.flatMap(student => (Array.isArray(student.learning_history)
                    ? student.learning_history
                    : []).map(item => [
                    String(student.mstn || ''),
                    fullName(student),
                    student.ten_lop || '',
                    `Bài ${item.exam}`,
                    formatDate(item.date),
                    toNumberCell(item.score)
                ]))
            ];
            const learningSheet = XLSX.utils.aoa_to_sheet(learningRows);
            learningSheet['!cols'] = [
                { wch: 18 }, { wch: 28 }, { wch: 14 }, { wch: 18 }, { wch: 16 }, { wch: 10 }
            ];
            XLSX.utils.book_append_sheet(
                workbook,
                learningSheet,
                'Học tập'
            );

            const attendanceRows = [
                ['MSTN', 'Thiếu nhi', 'Lớp', 'Đi sớm', 'Đi trễ', 'Có mặt', 'Vắng không phép', 'Vắng phép'],
                ...histories.map(student => [
                    String(student.mstn || ''),
                    fullName(student),
                    student.ten_lop || '',
                    student.early_count ?? 0,
                    student.late_count ?? 0,
                    student.present_count ?? 0,
                    student.unexcused_count ?? 0,
                    student.excused_count ?? 0
                ])
            ];
            const attendanceSheet = XLSX.utils.aoa_to_sheet(attendanceRows);
            attendanceSheet['!cols'] = [
                { wch: 18 }, { wch: 28 }, { wch: 14 }, { wch: 14 },
                { wch: 14 }, { wch: 14 }, { wch: 18 }, { wch: 14 }
            ];
            XLSX.utils.book_append_sheet(
                workbook,
                attendanceSheet,
                'Điểm danh'
            );

            const monthOrder = Array.from({ length: 12 }, (_, index) => (index + 8) % 12 + 1);
            const disciplineRows = [
                ['MSTN', 'Thiếu nhi', 'Lớp', ...monthOrder.map(month =>
                    `Tháng ${month} - ${month >= 9 ? academicYear[1] : academicYear[2]}`
                )],
                ...histories.map(student => {
                    const disciplineByMonth = new Map(
                        (Array.isArray(student.discipline_history) ? student.discipline_history : [])
                            .map(item => [Number(item.month), item.score])
                    );
                    return [
                        String(student.mstn || ''),
                        fullName(student),
                        student.ten_lop || '',
                        ...monthOrder.map(month => toNumberCell(disciplineByMonth.get(month)))
                    ];
                })
            ];
            const disciplineSheet = XLSX.utils.aoa_to_sheet(disciplineRows);
            disciplineSheet['!cols'] = [
                { wch: 18 }, { wch: 28 }, { wch: 14 },
                ...monthOrder.map(() => ({ wch: 14 }))
            ];
            XLSX.utils.book_append_sheet(
                workbook,
                disciplineSheet,
                'Kỷ luật'
            );
            return sendXlsx(res, workbook, `bang-diem-ca-nhan-${selectedYear.nien_khoa}`);
        } catch (error) {
            console.error('Lỗi xuất file bảng điểm GLV:', error);
            return res.status(500).json({ error: 'Lỗi máy chủ khi xuất file bảng điểm.' });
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