const path = require('path');
const ejs = require('ejs');
const puppeteer = require('puppeteer');
const ThiDuaModel = require('../../models/bdh/thi-dua-model');
const { getBdhBaseData } = require('../../utils/base-data-helper');

function getHonorRowClass(lop) {
    if (lop.is_bi_tich) return 'honor-orange';
    const tenNganh = (lop.nganh || '').toLowerCase();
    if (tenNganh.includes('ấu')) return 'honor-green';
    if (tenNganh.includes('thiếu')) return 'honor-blue';
    if (tenNganh.includes('nghĩa')) return 'honor-yellow';
    if (tenNganh.includes('hiệp')) return 'honor-brown';
    return 'honor-orange';
}

async function buildThiDuaData(sessionYearId, selectedMonth) {
    let danhSachThiDua = [];
    let coDanhDuList = [];

    if (!sessionYearId) {
        return { danhSachThiDua, coDanhDuList };
    }

    const rawData = await ThiDuaModel.getThiDuaTheoThang(sessionYearId, selectedMonth);

    danhSachThiDua = rawData.map(lop => {
        const slg = parseInt(lop.so_luong_tn) || 0;
        const soBuoiCN = parseInt(lop.so_buoi_cn) || 4;

        let ti_le_kl = 0;
        let ti_le_cc = 0;
        let ti_le_a = 0;

        if (slg > 0) {
            ti_le_kl = (parseFloat(lop.diem_kl) / (slg * 10)) * 100;
            ti_le_cc = (parseFloat(lop.diem_cc) / (slg * 10)) * 100;
            ti_le_a = soBuoiCN > 0 ? (parseInt(lop.diem_a) / (slg * soBuoiCN)) * 100 : 0;

            if (ti_le_kl > 100) ti_le_kl = 100;
            if (ti_le_cc > 100) ti_le_cc = 100;
            if (ti_le_a > 100) ti_le_a = 100;
        }

        const tongTiLe = ((ti_le_kl * 2) + (ti_le_cc * 3) + (ti_le_a * 3)) / 8;

        return {
            id_lop: lop.id_lop,
            nganh: lop.ten_nganh,
            khoi: lop.ten_khoi,
            is_bi_tich: Boolean(lop.is_bi_tich),
            nhom_thi_dua: lop.is_bi_tich ? 'Lớp Bí Tích' : lop.ten_nganh,
            ten_lop: lop.ten_lop,
            so_luong_tn: slg,
            diem_kl: parseFloat(lop.diem_kl).toFixed(1),
            ti_le_kl: ti_le_kl.toFixed(2),
            diem_cc: parseFloat(lop.diem_cc).toFixed(1),
            ti_le_cc: ti_le_cc.toFixed(2),
            diem_a: lop.diem_a,
            ti_le_a: ti_le_a.toFixed(2),
            tong_ti_le: tongTiLe.toFixed(2),
            honor_row_class: ''
        };
    });

    const biTichClasses = [];
    const groupedByNganh = {};

    danhSachThiDua.forEach(lop => {
        if (parseFloat(lop.tong_ti_le) <= 0) return;

        if (lop.is_bi_tich) {
            biTichClasses.push(lop);
        } else {
            const key = lop.nganh || lop.khoi;
            if (!groupedByNganh[key]) groupedByNganh[key] = [];
            groupedByNganh[key].push(lop);
        }
    });

    const top4Nganh = Object.values(groupedByNganh)
        .map(classes => {
            classes.sort((a, b) => parseFloat(b.tong_ti_le) - parseFloat(a.tong_ti_le));
            return classes[0];
        })
        .sort((a, b) => parseFloat(b.tong_ti_le) - parseFloat(a.tong_ti_le))
        .slice(0, 4);

    biTichClasses.sort((a, b) => parseFloat(b.tong_ti_le) - parseFloat(a.tong_ti_le));
    const topBiTich = biTichClasses.length > 0 ? [biTichClasses[0]] : [];

    coDanhDuList = [...top4Nganh, ...topBiTich]
        .sort((a, b) => parseFloat(b.tong_ti_le) - parseFloat(a.tong_ti_le));

    // Gắn class màu tô hàng cho 5 lớp lãnh Cờ Danh Dự
    const honorIds = new Set(coDanhDuList.map(c => c.id_lop));
    danhSachThiDua.forEach(lop => {
        if (honorIds.has(lop.id_lop)) {
            lop.honor_row_class = getHonorRowClass(lop);
        }
    });

    return { danhSachThiDua, coDanhDuList };
}

const ThiDuaController = {
    async getThiDuaPage(req, res) {
        try {
            const academicYears = await ThiDuaModel.getAcademicYears();
            const sessionYearId = req.session?.current_year_id || academicYears[0]?.id_cau_hinh_nam_hoc;

            const currentMonth = new Date().getMonth() + 1;
            const selectedMonth = parseInt(req.query.thang) || currentMonth;

            const { danhSachThiDua, coDanhDuList } = await buildThiDuaData(sessionYearId, selectedMonth);

            return res.render('bdh/thi-dua', {
                ...getBdhBaseData(req, `Thi Đua Tháng ${selectedMonth}`),
                academicYears,
                selectedYearId: sessionYearId,
                selectedMonth,
                danhSachThiDua,
                coDanhDuList
            });
        } catch (error) {
            console.error('❌ Lỗi tải trang thi đua:', error);
            return res.status(500).send('Đã xảy ra lỗi khi tải trang thi đua.');
        }
    },

    async exportThiDuaPdf(req, res) {
        let browser;
        try {
            const academicYears = await ThiDuaModel.getAcademicYears();
            const sessionYearId = req.session?.current_year_id || academicYears[0]?.id_cau_hinh_nam_hoc;
            const currentYear = academicYears.find(y => String(y.id_cau_hinh_nam_hoc) === String(sessionYearId));
            const nienKhoa = currentYear ? currentYear.nien_khoa : '';

            const currentMonth = new Date().getMonth() + 1;
            const selectedMonth = parseInt(req.query.thang) || currentMonth;

            const { danhSachThiDua } = await buildThiDuaData(sessionYearId, selectedMonth);

            const templatePath = path.join(__dirname, '../../views/bdh/thi-dua-pdf.ejs');
            const html = await ejs.renderFile(templatePath, {
                selectedMonth,
                nienKhoa,
                danhSachThiDua
            });

            browser = await puppeteer.launch({
                headless: 'new',
                args: ['--no-sandbox', '--disable-setuid-sandbox']
            });

            const page = await browser.newPage();
            await page.setContent(html, { waitUntil: 'networkidle0' });

            const pdfBuffer = await page.pdf({
                format: 'A4',
                landscape: true,
                printBackground: true,
                margin: { top: '0mm', right: '0mm', bottom: '0mm', left: '0mm' }
            });

            const fileName = `Thi_Dua_Thang_${selectedMonth}${nienKhoa ? '_' + nienKhoa : ''}.pdf`;
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);

            return res.send(Buffer.from(pdfBuffer));
        } catch (error) {
            console.error('❌ Lỗi xuất file PDF thi đua:', error);
            return res.status(500).send('Đã xảy ra lỗi khi xuất file PDF.');
        } finally {
            if (browser) await browser.close();
        }
    }
};

module.exports = ThiDuaController;