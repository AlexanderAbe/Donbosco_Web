const BaseGlvModel = require('../../models/glv/base-glv-model');
const DiemDanhModel = require('../../models/glv/diem-danh-model');
const { logAction } = require('../../utils/logger');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { broadcastBangDiemRefresh } = require('../../utils/bang-diem-realtime');
const XLSX = require('xlsx');
const { sendXlsx } = require('../../utils/xlsx-export-helper');

const attendanceSessionLabels = new Map([
    ['Lễ Thứ 3', 'T3'],
    ['Lễ Thứ 5', 'T5'],
    ['Lễ Chúa Nhật', 'Lễ'],
    ['Học Giáo Lý', 'GL']
]);

const attendanceStatusCodes = new Map([
    ['Đi sớm', 'S'],
    ['Đi trễ', 'T'],
    ['Có mặt', '-'],
    ['Vắng không phép', 'V'],
    ['Vắng phép', 'P']
]);

const getId = value => {
    const id = Number.parseInt(value, 10);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const getTodayKey = () => {
    const today = new Date();
    return [today.getFullYear(), today.getMonth() + 1, today.getDate()]
        .map((value, index) => index === 0 ? String(value) : String(value).padStart(2, '0'))
        .join('-');
};

const isFutureDate = value => /^\d{4}-\d{2}-\d{2}$/.test(value || '') && value > getTodayKey();

const isTodayDate = value => value === getTodayKey();

const getWeekday = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return null;
    }
    return date.getUTCDay();
};

const getLatestAttendanceDate = () => {
    const date = new Date(`${getTodayKey()}T00:00:00Z`);
    while (![0, 2, 4].includes(date.getUTCDay())) {
        date.setUTCDate(date.getUTCDate() - 1);
    }
    return date.toISOString().slice(0, 10);
};

const resolveAttendanceDate = value =>
    getWeekday(value) !== null ? value : getLatestAttendanceDate();

const getAttendanceRoom = (yearId, classId, attendanceDate, sessionType) =>
    `attendance_${yearId}_${classId}_${attendanceDate}_${encodeURIComponent(sessionType)}`;

const broadcastAttendanceUpdate = (req, yearId, classId, attendanceDate, sessionType, data) => {
    const io = req.app.get('io');
    if (io) {
        io.to(getAttendanceRoom(yearId, classId, attendanceDate, sessionType))
            .emit('attendance_entry_updated', {
                ...data,
                yearId,
                classId,
                attendanceDate,
                sessionType
            });
    }
};

const getSessionTypesForDate = value => {
    const weekDay = getWeekday(value);
    if (weekDay === null) return [];
    if (weekDay === 2) return ['Lễ Thứ 3'];
    if (weekDay === 4) return ['Lễ Thứ 5'];
    if (weekDay === 0) return ['Lễ Chúa Nhật', 'Học Giáo Lý'];
    return [];
};

const getMonthSessions = (year, month) => {
    const sessions = [];
    const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
    for (let day = 1; day <= daysInMonth; day += 1) {
        const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
        const date = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (weekday === 2) sessions.push({ date, type: 'Lễ Thứ 3' });
        else if (weekday === 4) sessions.push({ date, type: 'Lễ Thứ 5' });
        else if (weekday === 0) {
            sessions.push({ date, type: 'Lễ Chúa Nhật' });
            sessions.push({ date, type: 'Học Giáo Lý' });
        }
    }
    return sessions;
};

const getAutomaticQrSessionType = (sessionTypes, attendanceDate) => {
    if (!sessionTypes.length) return '';
    if (getWeekday(attendanceDate) !== 0 || !sessionTypes.includes('Học Giáo Lý')) {
        return sessionTypes[0];
    }

    const now = new Date();
    return now.getHours() >= 9 ? 'Học Giáo Lý' : 'Lễ Chúa Nhật';
};

const parseQrValue = value => {
    const rawValue = String(value || '').trim();
    if (!rawValue) return null;

    try {
        const payload = JSON.parse(rawValue);
        if (payload && (payload.id_tn || payload.mstn)) {
            return {
                studentId: getId(payload.id_tn),
                mstn: payload.mstn ? String(payload.mstn).trim() : null
            };
        }
    } catch (error) {
    }

    const studentMatch = rawValue.match(/^(?:student|id_tn)\s*:\s*(\d+)$/i);
    if (studentMatch) return { studentId: getId(studentMatch[1]), mstn: null };

    const mstnMatch = rawValue.match(/^mstn\s*:\s*(.+)$/i);
    if (mstnMatch) return { studentId: null, mstn: mstnMatch[1].trim() };

    const firstToken = rawValue.split(/\s+/)[0];
    return { studentId: null, mstn: firstToken };
};

const getQrAttendanceStatus = (attendanceDate, sessionType) => {
    if (sessionType !== 'Lễ Chúa Nhật' || getWeekday(attendanceDate) !== 0) return 'Có mặt';

    const now = new Date();
    const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((value, index) => index === 0 ? String(value) : String(value).padStart(2, '0'))
        .join('-');
    const beforeEarlyDeadline = now.getHours() < 7
        || (now.getHours() === 7 && now.getMinutes() < 45);

    return attendanceDate === today && beforeEarlyDeadline ? 'Đi sớm' : 'Có mặt';
};

const DiemDanhController = {
    async getQrDiemDanh(req, res) {
        try {
            const idGlv = req.session.user.id_glv;
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            const classes = selectedYearId ? await BaseGlvModel.getAssignedClasses(idGlv, selectedYearId) : [];
            const requestedClass = getId(req.query.id_lop);
            const selectedClassId = classes.some(item => item.id_lop === requestedClass)
                ? requestedClass
                : classes[0]?.id_lop;
            const selectedDate = resolveAttendanceDate(req.query.ngay_diem_danh);
            const sessionTypes = getSessionTypesForDate(selectedDate);
            const sessionType = sessionTypes.includes(req.query.loai_buoi)
                ? req.query.loai_buoi
                : getAutomaticQrSessionType(sessionTypes, selectedDate);

            return res.render('glv/diem-danh-qr', {
                title: 'Quét QR điểm danh', selectedYearId, classes,
                selectedClassId, sessionTypes, sessionType, selectedDate,
                todayKey: getTodayKey(),
                isFutureDate: isFutureDate(selectedDate)
            });
        } catch (error) {
            console.error('Lỗi tải trang quét QR GLV:', error);
            return res.status(500).send('Lỗi server khi tải trang quét QR.');
        }
    },

    async getDiemDanh(req, res) {
        try {
            const idGlv = req.session.user.id_glv;
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            const classes = selectedYearId ? await BaseGlvModel.getAssignedClasses(idGlv, selectedYearId) : [];
            const requestedClass = getId(req.query.id_lop);
            const selectedClassId = classes.some(item => item.id_lop === requestedClass)
                ? requestedClass
                : classes[0]?.id_lop;
            const selectedDate = resolveAttendanceDate(req.query.ngay_diem_danh);
            const sessionTypes = getSessionTypesForDate(selectedDate);
            const sessionType = sessionTypes.includes(req.query.loai_buoi)
                ? req.query.loai_buoi
                : sessionTypes[0] || '';
            const students = selectedYearId && selectedClassId
                && sessionType
                ? await DiemDanhModel.getAttendanceStudents(idGlv, selectedYearId, selectedClassId, selectedDate, sessionType)
                : [];

            return res.render('glv/diem-danh', {
                title: 'Điểm danh thiếu nhi', selectedYearId, classes,
                selectedClassId, sessionTypes, sessionType, selectedDate, students,
                todayKey: getTodayKey(),
                isFutureDate: isFutureDate(selectedDate),
                isQrDate: isTodayDate(selectedDate),
                message: req.query.message || null, error: req.query.error || null
            });
        } catch (error) {
            console.error('Lỗi tải trang điểm danh GLV:', error);
            return res.status(500).send('Lỗi server khi tải trang điểm danh.');
        }
    },

    async exportMonthlyAttendance(req, res) {
        const idGlv = req.session.user?.id_glv;
        const classId = getId(req.body?.id_lop);
        const month = getId(req.body?.thang);
        if (!classId || !month || month > 12) {
            return res.status(400).json({ error: 'Lớp hoặc tháng điểm danh không hợp lệ.' });
        }

        try {
            const years = await BaseGlvModel.getAcademicYears(idGlv);
            const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
            const academicYear = /^(\d{4})-(\d{4})$/.exec(selectedYear?.nien_khoa || '');
            if (!selectedYearId || !academicYear) {
                return res.status(400).json({ error: 'Không xác định được niên khóa để xuất điểm danh.' });
            }

            const calendarYear = Number(month >= 9 ? academicYear[1] : academicYear[2]);
            const attendanceData = await DiemDanhModel.getMonthlyAttendanceForExport(
                idGlv,
                selectedYearId,
                classId,
                calendarYear,
                month
            );
            const sessions = getMonthSessions(calendarYear, month);
            const formatDate = value =>
                `${value.slice(8, 10)}/${value.slice(5, 7)}/${value.slice(0, 4)}`;
            const rows = [
                ['STT', 'Mã TN', 'Tên thánh', 'Họ và tên lót', 'Tên',
                    ...sessions.map(session => formatDate(session.date))],
                ['', '', '', '', '', ...sessions.map(session => attendanceSessionLabels.get(session.type))],
                ...attendanceData.students.map((student, index) => [
                    index + 1,
                    String(student.mstn || ''),
                    student.ten_thanh || '',
                    student.ho_va_ten_lot || '',
                    student.ten || '',
                    ...sessions.map(session => {
                        const status = student.attendance[`${session.date}|${session.type}`];
                        if (!status) return '';
                        const code = attendanceStatusCodes.get(status);
                        if (!code) throw new Error(`Trạng thái điểm danh không hợp lệ khi xuất file: ${status}`);
                        return code;
                    })
                ])
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Điểm danh');
            return sendXlsx(
                res,
                workbook,
                `diem-danh-${attendanceData.className}-thang-${month}-${calendarYear}`
            );
        } catch (error) {
            console.error('Lỗi xuất file điểm danh GLV:', error);
            const status = error.code === 'FORBIDDEN' ? 403 : 500;
            return res.status(status).json({
                error: status === 403 ? error.message : 'Lỗi máy chủ khi xuất file điểm danh.'
            });
        }
    },

    async saveQrDiemDanh(req, res) {
        const idGlv = req.session.user?.id_glv;
        const yearId = getId(req.body.nien_khoa);
        const classId = getId(req.body.id_lop);
        const sessionType = req.body.loai_buoi;
        const attendanceDate = req.body.ngay_diem_danh;
        const attendance = Array.isArray(req.body.attendance) ? req.body.attendance : [];
        const unmarkedStatus = 'Vắng không phép';

        try {
            if (isFutureDate(attendanceDate)) {
                throw new Error('Không thể lưu điểm danh cho ngày chưa tới.');
            }
            if (!getSessionTypesForDate(attendanceDate).includes(sessionType)) {
                throw new Error('Loại buổi không phù hợp với ngày đã chọn.');
            }

            await DiemDanhModel.saveAttendance(
                idGlv, yearId, classId, attendanceDate, sessionType, attendance, unmarkedStatus,
                {
                    id_tk: req.session.user?.id_tk,
                    action: `Lưu điểm danh thành công cho Lớp ID: ${classId} (Ngày: ${attendanceDate}, Buổi: ${sessionType}, Số trạng thái gửi lên: ${attendance.length}, Trạng thái mặc định cho dòng còn lại: ${unmarkedStatus})`,
                    status: 'Thành công'
                }
            );
            broadcastBangDiemRefresh(req, yearId);
            const savedStudents = await DiemDanhModel.getAttendanceStudents(
                idGlv, yearId, classId, attendanceDate, sessionType
            );
            savedStudents.forEach(student => broadcastAttendanceUpdate(
                req, yearId, classId, attendanceDate, sessionType,
                { studentId: student.id_tn, status: student.trang_thai_diem_danh, saved: student.da_luu }
            ));

            const query = new URLSearchParams({
                nien_khoa: yearId, id_lop: classId, loai_buoi: sessionType,
                ngay_diem_danh: attendanceDate, message: 'Đã lưu điểm danh QR.'
            });
            return res.redirect(`/glv/diem-danh?${query.toString()}`);
        } catch (error) {
            console.error('Lỗi lưu điểm danh QR GLV:', error);
            const errMessage = error.message || 'Không thể lưu điểm danh.';

            await logAction(
                req,
                `Lưu điểm danh QR thất bại cho Lớp ID: ${classId} (Ngày: ${attendanceDate}, Buổi: ${sessionType}): ${errMessage}`,
                'Thất bại'
            );

            const query = new URLSearchParams({
                nien_khoa: yearId || '', id_lop: classId || '', loai_buoi: sessionType || '',
                ngay_diem_danh: attendanceDate || '', error: errMessage
            });
            return res.redirect(`/glv/diem-danh?${query.toString()}`);
        }
    },

    async saveAttendanceEntry(req, res) {
        const idGlv = req.session.user?.id_glv;
        const yearId = getId(req.body.nien_khoa);
        const classId = getId(req.body.id_lop);
        const studentId = getId(req.body.id_tn);
        const sessionType = req.body.loai_buoi;
        const attendanceDate = req.body.ngay_diem_danh;
        const status = req.body.trang_thai;

        try {
            if (!yearId || !classId || !studentId
                || isFutureDate(attendanceDate)
                || !getSessionTypesForDate(attendanceDate).includes(sessionType)) {
                await logAction(
                    req,
                    `Lưu điểm danh từng em thất bại (Học viên ID: ${studentId || 'N/A'}, Lớp ID: ${classId || 'N/A'}, Ngày: ${attendanceDate || 'N/A'}, Buổi: ${sessionType || 'N/A'}): Thông tin điểm danh không hợp lệ`,
                    'Thất bại'
                );
                return res.status(400).json({ success: false, message: 'Thông tin điểm danh không hợp lệ.' });
            }
            await DiemDanhModel.saveStudentAttendance(
                idGlv, yearId, classId, studentId, attendanceDate, sessionType, status,
                {
                    id_tk: req.session.user?.id_tk,
                    action: `Lưu điểm danh từng em thành công (Học viên ID: ${studentId}, Lớp ID: ${classId}, Ngày: ${attendanceDate}, Buổi: ${sessionType}, Trạng thái: ${status})`,
                    status: 'Thành công'
                }
            );
            broadcastBangDiemRefresh(req, yearId);
            broadcastAttendanceUpdate(req, yearId, classId, attendanceDate, sessionType, {
                studentId,
                status,
                saved: true
            });
            return res.json({ success: true });
        } catch (error) {
            console.error('Lỗi lưu điểm danh thiếu nhi:', error);
            await logAction(
                req,
                `Lưu điểm danh từng em thất bại (Học viên ID: ${studentId || 'N/A'}, Lớp ID: ${classId || 'N/A'}, Ngày: ${attendanceDate || 'N/A'}, Buổi: ${sessionType || 'N/A'}, Trạng thái: ${status || 'N/A'}): ${error.message || 'Không thể lưu điểm danh.'}`,
                'Thất bại'
            );
            const statusCode = error.code === 'FORBIDDEN' ? 403 : 500;
            return res.status(statusCode).json({
                success: false,
                message: statusCode === 403 ? error.message : 'Không thể lưu điểm danh.'
            });
        }
    },

    async scanDiemDanh(req, res) {
        const idGlv = req.session.user?.id_glv;
        const yearId = getId(req.body.nien_khoa);
        const classId = getId(req.body.id_lop);
        const sessionType = req.body.loai_buoi;
        const attendanceDate = req.body.ngay_diem_danh;
        const qrPayload = parseQrValue(req.body.qr_value);

        try {
            if (isFutureDate(attendanceDate)) {
                throw new Error('Không thể quét QR cho ngày chưa tới.');
            }
            if (!qrPayload || !getSessionTypesForDate(attendanceDate).includes(sessionType)) {
                throw new Error('QR, ngày hoặc loại buổi không hợp lệ.');
            }

            const status = getQrAttendanceStatus(attendanceDate, sessionType);
            const student = await DiemDanhModel.markAttendanceByQr(
                idGlv, yearId, classId, qrPayload.studentId, qrPayload.mstn,
                attendanceDate, sessionType, status,
                {
                    id_tk: req.session.user?.id_tk,
                    action: `Quét QR điểm danh thành công (Lớp ID: ${classId}, Học viên ID: ${qrPayload.studentId || `MSTN ${qrPayload.mstn}`}, Ngày: ${attendanceDate}, Buổi: ${sessionType}, Trạng thái: ${status})`,
                    status: 'Thành công'
                }
            );
            broadcastBangDiemRefresh(req, yearId);
            broadcastAttendanceUpdate(req, yearId, classId, attendanceDate, sessionType, {
                studentId: student.id_tn,
                status,
                saved: true
            });
            return res.json({ success: true, status, student: { name: student.ho_ten, mstn: student.mstn } });
        } catch (error) {
            console.error('Lỗi quét QR điểm danh:', error);
            await logAction(
                req,
                `Quét QR điểm danh thất bại (Lớp ID: ${classId || 'N/A'}, Ngày: ${attendanceDate || 'N/A'}, Buổi: ${sessionType || 'N/A'}): ${error.message}`,
                'Thất bại'
            );
            return res.status(400).json({ success: false, message: error.message || 'Không thể ghi nhận QR.' });
        }
    }
};

module.exports = DiemDanhController;