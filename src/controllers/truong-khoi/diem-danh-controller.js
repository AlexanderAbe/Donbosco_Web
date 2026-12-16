const { getTruongKhoiBaseData } = require('../../utils/base-data-helper');
const LopModel = require('../../models/truong-khoi/lop-model');
const DiemDanhModel = require('../../models/truong-khoi/diem-danh-model');
const { getCurrentYear } = require('../../utils/current-year-helper');
const { logAction } = require('../../utils/logger');
const { broadcastBangDiemRefresh } = require('../../utils/bang-diem-realtime');
const XLSX = require('xlsx');
const { sendXlsx } = require('../../utils/xlsx-export-helper');

const attendanceStatusCodes = new Map([
    ['Có mặt', '-'],
    ['Đi sớm', 'S'],
    ['Đi trễ', 'T'],
    ['Vắng có phép', 'P'],
    ['Vắng không phép', 'V']
]);

const attendanceStatusesByCode = new Map([
    ['-', 'Có mặt'],
    ['S', 'Đi sớm'],
    ['T', 'Đi trễ'],
    ['P', 'Vắng có phép'],
    ['V', 'Vắng không phép']
]);

const attendanceSessionsByWeekday = new Map([
    [0, ['Lễ Chúa Nhật', 'Học Giáo Lý']],
    [2, ['Lễ Thứ 3']],
    [4, ['Lễ Thứ 5']]
]);
const MAX_ATTENDANCE_RANGE_DAYS = 31;

const getId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getWeekday = value => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || '')) return null;
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1
        || date.getUTCDate() !== day) return null;
    return date.getUTCDay();
};

const isValidAttendanceSession = (attendanceDate, sessionType) =>
    getWeekday(attendanceDate) !== null
    && ['Lễ Thứ 3', 'Lễ Thứ 5', 'Lễ Chúa Nhật', 'Học Giáo Lý'].includes(sessionType);

const normalizeStatus = (value = '') => {
    const status = String(value || '').trim();
    const statusFromCode = attendanceStatusesByCode.get(status.toUpperCase());
    if (statusFromCode) return statusFromCode;
    if (status === 'Vắng phép' || status === 'Vắng có phép') return 'Vắng có phép';
    return status;
};

const broadcastAttendanceUpdate = (req, yearId, classId, attendanceDate, sessionType, data) => {
    const io = req.app.get('io');
    io?.to(`attendance_${yearId}_${classId}_${attendanceDate}_${encodeURIComponent(sessionType)}`)
        .emit('attendance_entry_updated', {
            ...data,
            yearId,
            classId,
            attendanceDate,
            sessionType
        });
};

const formatDateKey = (value) => {
    if (!value) return 'unknown';
    if (typeof value === 'string') {
        const dateMatch = value.match(/^(\d{4}-\d{2}-\d{2})/);
        if (dateMatch) return dateMatch[1];
    }
    const date = value instanceof Date ? value : new Date(value);
    if (Number.isNaN(date.getTime())) return 'unknown';
    return [
        date.getFullYear(),
        String(date.getMonth() + 1).padStart(2, '0'),
        String(date.getDate()).padStart(2, '0')
    ].join('-');
};

const getAttendanceDateRange = query => {
    if (query.from !== undefined || query.to !== undefined) {
        const startDate = typeof query.from === 'string' ? query.from : '';
        const endDate = typeof query.to === 'string' ? query.to : '';
        const rangeLength = (
            Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)
        ) / 86400000 + 1;
        if (getWeekday(startDate) === null || getWeekday(endDate) === null
            || !Number.isInteger(rangeLength) || rangeLength < 1
            || rangeLength > MAX_ATTENDANCE_RANGE_DAYS) {
            return null;
        }
        return { startDate, endDate };
    }

    const today = new Date();
    const startDate = new Date(
        today.getFullYear(),
        today.getMonth(),
        today.getDate() - (MAX_ATTENDANCE_RANGE_DAYS - 1)
    );
    return {
        startDate: formatDateKey(startDate),
        endDate: formatDateKey(today)
    };
};

const formatDateVi = (value, options = {}) => {
    if (!value) return '-';
    const dateKey = formatDateKey(value);
    if (dateKey === 'unknown') return '-';
    const [year, month, day] = dateKey.split('-').map(Number);
    return new Date(year, month - 1, day).toLocaleDateString('vi-VN', options);
};

const buildAttendanceReport = (attendance = [], startDate, endDate) => {
    const normalized = attendance
        .filter(item => item.ngay_diem_danh)
        .map((item) => ({
            ...item,
            _status: normalizeStatus(item.trang_thai),
            _fullName: [item.ten_thanh, item.ho_va_ten_lot, item.ten].filter(Boolean).join(' '),
            _dateKey: formatDateKey(item.ngay_diem_danh),
            _dateLabel: formatDateVi(item.ngay_diem_danh, { day: '2-digit', month: '2-digit', year: 'numeric' }),
            _dateGroupLabel: formatDateVi(item.ngay_diem_danh, { weekday: 'short', day: '2-digit', month: '2-digit', year: 'numeric' })
        }))
        .sort((a, b) => {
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

    const summaryMap = new Map();
    normalized.forEach((item) => {
        const sessionKey = `${item._dateKey}|${item.loai_buoi || 'Buổi'}|${item.ten_lop || 'Chưa có lớp'}`;
        const current = summaryMap.get(sessionKey) || {
            dateKey: item._dateKey,
            dateLabel: item._dateLabel,
            loai_buoi: item.loai_buoi || 'Chưa xác định',
            ten_lop: item.ten_lop || 'Chưa có lớp',
            total: 0,
            'Đi sớm': 0,
            'Đi trễ': 0,
            'Có mặt': 0,
            'Vắng có phép': 0,
            'Vắng không phép': 0
        };

        current.total += 1;
        current[item._status] = (current[item._status] || 0) + 1;
        summaryMap.set(sessionKey, current);
    });

    const summaryRows = [...summaryMap.values()].sort((a, b) => new Date(b.dateKey) - new Date(a.dateKey));

    const sessionOrder = ['Lễ Thứ 3', 'Lễ Thứ 5', 'Lễ Chúa Nhật', 'Học Giáo Lý'];
    const groupsByDate = [];
    if (startDate && endDate) {
        const date = new Date(`${startDate}T00:00:00.000Z`);
        while (date.toISOString().slice(0, 10) <= endDate) {
            const dateKey = date.toISOString().slice(0, 10);
            const sessionTypes = attendanceSessionsByWeekday.get(date.getUTCDay()) || [];
            sessionTypes.forEach(sessionType => {
                groupsByDate.push({
                    dateKey,
                    filterKey: `${dateKey}|${sessionType}`,
                    label: formatDateVi(dateKey, {
                        weekday: 'short',
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric'
                    }),
                    sessionType
                });
            });
            date.setUTCDate(date.getUTCDate() + 1);
        }
    } else {
        const groupsByKey = new Map();
        normalized.forEach(item => {
            const sessionType = item.loai_buoi || 'Chưa xác định';
            const filterKey = `${item._dateKey}|${sessionType}`;
            if (!groupsByKey.has(filterKey)) {
                groupsByKey.set(filterKey, {
                    dateKey: item._dateKey,
                    filterKey,
                    label: item._dateGroupLabel,
                    sessionType
                });
            }
        });
        groupsByDate.push(...groupsByKey.values());
    }

    const dateGroups = groupsByDate.sort((a, b) => {
        const dateDiff = new Date(b.dateKey) - new Date(a.dateKey);
        if (dateDiff !== 0) return dateDiff;
        return (sessionOrder.indexOf(a.sessionType) - sessionOrder.indexOf(b.sessionType) + sessionOrder.length) % sessionOrder.length;
    });

    const studentsByKey = new Map();
    attendance.forEach((item) => {
        const studentKey = `${item.id_tn}:${item.id_lop}`;
        if (!studentsByKey.has(studentKey)) {
            studentsByKey.set(studentKey, { ...item, attendanceBySession: {} });
        }
    });
    normalized.forEach((item) => {
        const studentKey = `${item.id_tn}:${item.id_lop}`;
        const sessionKey = `${item._dateKey}|${item.loai_buoi || 'Chưa xác định'}`;
        studentsByKey.get(studentKey).attendanceBySession[sessionKey] = item._status;
    });
    const students = [...studentsByKey.values()].sort((a, b) => {
        const classComparison = (a.ten_lop || '').localeCompare(b.ten_lop || '', 'vi');
        if (classComparison !== 0) return classComparison;
        const nameComparison = (a.ten || '').localeCompare(b.ten || '', 'vi');
        if (nameComparison !== 0) return nameComparison;
        return (a.ho_va_ten_lot || '').localeCompare(b.ho_va_ten_lot || '', 'vi');
    });
    const classes = [...new Map(attendance.map(item => [
        item.id_lop,
        { id_lop: item.id_lop, ten_lop: item.ten_lop }
    ])).values()].sort((a, b) => (a.ten_lop || '').localeCompare(b.ten_lop || '', 'vi'));

    const stats = {
        total: normalized.length,
        present: normalized.filter((item) => ['Có mặt', 'Đi sớm'].includes(item._status)).length,
        late: normalized.filter((item) => item._status === 'Đi trễ').length,
        excused: normalized.filter((item) => item._status === 'Vắng có phép').length,
        absent: normalized.filter((item) => item._status === 'Vắng không phép').length
    };

    return { attendance: normalized, summaryRows, dateGroups, students, classes, stats };
};

const DiemDanhController = {
    async getPage(req, res) {
        try {
            const years = await LopModel.getAcademicYears(req.session.user.id_glv);
            const { selectedYearId } = getCurrentYear(years, req.session);
            const dateRange = getAttendanceDateRange(req.query);
            if (!dateRange) {
                return res.status(400).send('Khoảng ngày lọc phải hợp lệ và không vượt quá 31 ngày.');
            }
            const rawAttendance = selectedYearId
                ? await DiemDanhModel.getPageData(
                    req.session.user.id_glv,
                    selectedYearId,
                    dateRange.startDate,
                    dateRange.endDate
                )
                : [];

            const attendanceData = buildAttendanceReport(
                rawAttendance,
                dateRange.startDate,
                dateRange.endDate
            );

            return res.render('truong-khoi/diem-danh', {
                ...getTruongKhoiBaseData(req, 'Chi tiết điểm danh'),
                title: 'Quản lý điểm danh',
                layout: 'layouts/truong-khoi-layout',
                selectedYearId,
                attendanceStartDate: dateRange.startDate,
                attendanceEndDate: dateRange.endDate,
                attendance: attendanceData.attendance,
                attendanceSummary: attendanceData.summaryRows,
                dateGroups: attendanceData.dateGroups,
                students: attendanceData.students,
                classes: attendanceData.classes,
                attendanceStats: attendanceData.stats
            });
        } catch (error) {
            console.error('Lỗi tải trang điểm danh:', error);
            return res.status(500).send('Lỗi server khi tải trang điểm danh.');
        }
    },

    async saveAttendanceEntry(req, res) {
        const idTruongKhoi = getId(req.session.user?.id_glv);
        const classId = getId(req.body?.id_lop);
        const studentId = getId(req.body?.id_tn);
        const attendanceDate = String(req.body?.ngay_diem_danh || '').trim();
        const sessionType = req.body?.loai_buoi;
        const rawStatus = String(req.body?.trang_thai ?? '').trim();
        const normalizedStatus = rawStatus ? normalizeStatus(rawStatus) : '';
        const status = normalizedStatus === 'Vắng có phép' ? 'Vắng phép' : normalizedStatus;

        if (!idTruongKhoi || !classId || !studentId
            || !isValidAttendanceSession(attendanceDate, sessionType)
            || (rawStatus && !attendanceStatusCodes.has(normalizedStatus))) {
            return res.status(400).json({
                success: false,
                message: 'Thông tin điểm danh không hợp lệ.'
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

            await DiemDanhModel.saveAttendanceEntry(
                idTruongKhoi,
                selectedYearId,
                classId,
                studentId,
                attendanceDate,
                sessionType,
                status || null,
                {
                    id_tk: req.session.user?.id_tk,
                    action: `Cập nhật điểm danh trưởng khối (Học viên ID: ${studentId}, Lớp ID: ${classId}, Ngày: ${attendanceDate}, Buổi: ${sessionType}, Trạng thái: ${status || 'Đã xóa'})`,
                    status: 'Thành công'
                }
            );
            broadcastAttendanceUpdate(req, selectedYearId, classId, attendanceDate, sessionType, {
                studentId,
                status,
                saved: Boolean(status)
            });
            broadcastBangDiemRefresh(req, selectedYearId);
            return res.json({
                success: true,
                statusCode: status ? attendanceStatusCodes.get(normalizeStatus(status)) : ''
            });
        } catch (error) {
            console.error('Lỗi cập nhật điểm danh trưởng khối:', error);
            await logAction(
                req,
                `Cập nhật điểm danh trưởng khối thất bại (Học viên ID: ${studentId}, Lớp ID: ${classId}, Ngày: ${attendanceDate}, Buổi: ${sessionType}): ${error.message || 'Không thể cập nhật điểm danh.'}`,
                'Thất bại'
            );
            const statusCode = error.code === 'FORBIDDEN' ? 403
                : error.code === 'INVALID_ATTENDANCE' ? 400
                    : 500;
            return res.status(statusCode).json({
                success: false,
                message: statusCode === 500 ? 'Không thể cập nhật điểm danh.' : error.message
            });
        }
    },

    async exportAttendance(req, res) {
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

            const report = buildAttendanceReport(
                await DiemDanhModel.getAttendanceForExport(
                    req.session.user.id_glv,
                    selectedYearId
                )
            );
            const selectedStudents = report.students.filter(item =>
                selectedKeys.has(`${item.id_tn}:${item.id_lop}`)
            );
            const gradeNames = [...new Set(selectedStudents
                .map(item => String(item.ten_khoi || '').trim())
                .filter(Boolean))];
            const rows = [
                ['STT', 'MSTN', 'Tên thánh', 'Họ và tên lót', 'Tên', 'Lớp',
                    ...report.dateGroups.map(group => `${group.label} - ${group.sessionType}`)],
                ...selectedStudents.map((item, index) => [
                    index + 1,
                    String(item.mstn || ''),
                    item.ten_thanh || '',
                    item.ho_va_ten_lot || '',
                    item.ten || '',
                    item.ten_lop || '',
                    ...report.dateGroups.map(group => {
                        const status = item.attendanceBySession[group.filterKey];
                        if (!status) return '';
                        const code = attendanceStatusCodes.get(status);
                        if (!code) throw new Error(`Trạng thái điểm danh không hợp lệ khi xuất file: ${status}`);
                        return code;
                    })
                ])
            ];
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet(rows), 'Điểm danh');
            return sendXlsx(res, workbook, `diem-danh-${gradeNames.join('-') || 'truong-khoi'}`);
        } catch (error) {
            console.error('Lỗi xuất file điểm danh trưởng khối:', error);
            return res.status(500).json({ error: 'Không thể xuất file Excel điểm danh.' });
        }
    }
};

module.exports = DiemDanhController;
