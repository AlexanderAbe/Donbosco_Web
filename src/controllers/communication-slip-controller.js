const PDFDocument = require('pdfkit');
const BaseGlvModel = require('../models/glv/base-glv-model');
const LopModel = require('../models/truong-khoi/lop-model');
const CommunicationSlipModel = require('../models/communication-slip-model');
const { getCurrentYear } = require('../utils/current-year-helper');
const { getAcademicMonths } = require('../utils/academic-months');
const writeCommunicationSlipPdf = require('../utils/communication-slip-pdf');

const getId = value => {
    const id = Number(value);
    return Number.isSafeInteger(id) && id > 0 ? id : null;
};

const getAcademicYears = (role, idGlv) => (
    role === 'glv'
        ? BaseGlvModel.getAcademicYears(idGlv)
        : LopModel.getAcademicYears(idGlv)
);

const createMonthlySlipsHandler = (role, asPdf = false) => async (req, res) => {
    const idGlv = getId(req.session.user?.id_glv);
    const month = getId(req.query.month);
    if (!idGlv || !month || month > 12) {
        return res.status(400).json({ error: 'Tháng in phiếu liên lạc không hợp lệ.' });
    }

    try {
        const years = await getAcademicYears(role, idGlv);
        const { selectedYearId, selectedYear } = getCurrentYear(years, req.session);
        const yearId = getId(selectedYearId);
        const yearMatch = /^(\d{4})-(\d{4})$/.exec(selectedYear?.nien_khoa || '');
        if (!yearId || !yearMatch) {
            return res.status(400).json({ error: 'Không xác định được niên khóa để in phiếu liên lạc.' });
        }

        const academicMonths = getAcademicMonths(selectedYear.nien_khoa);
        const selectedMonth = academicMonths.find(item => item.month === month);
        if (!selectedMonth) {
            return res.status(400).json({ error: 'Tháng không thuộc niên khóa hiện tại.' });
        }

        const students = await CommunicationSlipModel.getMonthlySlips(
            role,
            idGlv,
            yearId,
            month,
            Number(yearMatch[1]),
            Number(yearMatch[2])
        );
        const data = {
            academicYear: selectedYear.nien_khoa,
            month,
            monthYear: selectedMonth.year,
            students
        };
        if (!asPdf) return res.json(data);
        if (!students.length) {
            return res.status(404).json({ error: 'Không có thiếu nhi trong phạm vi được phân công để xuất phiếu.' });
        }

        const fileName = `Phieu_Lien_Lac_Thang_${month}_${selectedMonth.year}.pdf`;
        const pdf = new PDFDocument({ size: 'A5', margin: 0 });
        const handlePdfError = error => {
            console.error(`Lỗi tạo PDF phiếu liên lạc ${role}:`, error);
            if (res.headersSent) return res.destroy(error);
            res.removeHeader('Content-Type');
            res.removeHeader('Content-Disposition');
            return res.status(500).json({ error: 'Không thể tạo file PDF phiếu liên lạc.' });
        };
        pdf.on('error', error => {
            handlePdfError(error);
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
        pdf.pipe(res);
        writeCommunicationSlipPdf(pdf, data);
        pdf.end();
        return;
    } catch (error) {
        console.error(`Lỗi tải dữ liệu phiếu liên lạc ${role}:`, error);
        if (res.headersSent) return res.destroy(error);
        if (asPdf) {
            res.removeHeader('Content-Type');
            res.removeHeader('Content-Disposition');
        }
        return res.status(500).json({ error: 'Không thể tải dữ liệu phiếu liên lạc.' });
    }
};

module.exports = {
    getGlvMonthlySlips: createMonthlySlipsHandler('glv'),
    getGlvMonthlySlipsPdf: createMonthlySlipsHandler('glv', true),
    getTruongKhoiMonthlySlips: createMonthlySlipsHandler('truong-khoi'),
    getTruongKhoiMonthlySlipsPdf: createMonthlySlipsHandler('truong-khoi', true)
};
