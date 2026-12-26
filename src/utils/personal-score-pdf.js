const path = require('path');
const PDFDocument = require('pdfkit');

const PAGE_MARGIN = 52;
const formatDate = value => {
    if (!value) return '-';
    const match = String(value).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return match ? `${match[3]}/${match[2]}/${match[1]}` : String(value);
};
const displayValue = value => (
    value === null || value === undefined || value === '' ? '-' : String(value)
);

const createPersonalScorePdf = (histories, academicYear) => new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: PAGE_MARGIN });
    const chunks = [];
    const fontsPath = path.join(__dirname, '../../public/fonts');
    const logoPath = path.join(__dirname, '../../public/imgs/Logo.png');
    const bottom = () => doc.page.height - PAGE_MARGIN;
    let currentStudentName = '';

    doc.on('data', chunk => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.registerFont('Roboto', path.join(fontsPath, 'Roboto-Regular.ttf'));
    doc.registerFont('Roboto-Bold', path.join(fontsPath, 'Roboto-Bold.ttf'));

    const drawWatermark = () => {
        const watermarkSize = 360;
        doc.save();
        doc.opacity(0.1);
        doc.image(
            logoPath,
            (doc.page.width - watermarkSize) / 2,
            (doc.page.height - watermarkSize) / 2,
            { width: watermarkSize }
        );
        doc.restore();
    };

    const startContinuationPage = () => {
        doc.addPage({ size: 'A4', margin: PAGE_MARGIN });
        drawWatermark();
        doc.font('Roboto-Bold').fontSize(9).fillColor('#475569')
            .text(`BẢNG ĐIỂM CÁ NHÂN · ${currentStudentName} (tiếp theo)`);
        doc.moveDown(0.75);
    };

    const ensureSpace = height => {
        if (doc.y + height > bottom()) startContinuationPage();
    };

    const drawSectionTitle = title => {
        ensureSpace(48);
        doc.font('Roboto-Bold').fontSize(10).fillColor('#1e3a8a')
            .text(title, { continued: false });
        doc.moveDown(0.35);
    };

    const drawTable = (headers, rows, columnWeights) => {
        const tableX = doc.page.margins.left;
        const tableWidth = doc.page.width - doc.page.margins.left - doc.page.margins.right;
        const weightsTotal = columnWeights.reduce((total, weight) => total + weight, 0);
        const columnWidths = columnWeights.map(weight => tableWidth * weight / weightsTotal);
        const cellPadding = 5;
        const minimumRowHeight = 22;

        const measureRow = (values, isHeader) => {
            doc.font(isHeader ? 'Roboto-Bold' : 'Roboto').fontSize(isHeader ? 8.5 : 9);
            return Math.max(
                minimumRowHeight,
                ...values.map((value, index) => doc.heightOfString(displayValue(value), {
                    width: columnWidths[index] - cellPadding * 2
                }) + cellPadding * 2)
            );
        };

        const drawRow = (values, y, height, isHeader) => {
            const startingX = doc.x;
            const startingY = doc.y;
            doc.font(isHeader ? 'Roboto-Bold' : 'Roboto').fontSize(isHeader ? 8.5 : 9);
            let x = tableX;
            values.forEach((value, index) => {
                const width = columnWidths[index];
                doc.save();
                doc.fillColor('#e2e8f0')
                    .fillOpacity(isHeader ? 0.75 : 0)
                    .strokeColor('#64748b')
                    .lineWidth(0.5)
                    .rect(x, y, width, height)
                    .fillAndStroke();
                doc.fillOpacity(1).fillColor('#111827').text(displayValue(value), x + cellPadding, y + cellPadding, {
                    width: width - cellPadding * 2,
                    height: height - cellPadding * 2,
                    align: 'center',
                    valign: 'center'
                });
                doc.restore();
                x += width;
            });
            doc.x = startingX;
            doc.y = startingY;
        };

        const headerHeight = measureRow(headers, true);
        const dataHeights = rows.map(row => measureRow(row, false));
        ensureSpace(headerHeight + (dataHeights[0] || minimumRowHeight));
        drawRow(headers, doc.y, headerHeight, true);
        doc.y += headerHeight;

        rows.forEach((row, index) => {
            const rowHeight = dataHeights[index];
            if (doc.y + rowHeight > bottom()) {
                startContinuationPage();
                drawRow(headers, doc.y, headerHeight, true);
                doc.y += headerHeight;
            }
            drawRow(row, doc.y, rowHeight, false);
            doc.y += rowHeight;
        });
        doc.moveDown(0.4);
    };

    try {
        histories.forEach((student, index) => {
            if (index > 0) doc.addPage({ size: 'A4', margin: PAGE_MARGIN });
            currentStudentName = [
                student.ten_thanh,
                student.ho_va_ten_lot,
                student.ten
            ].filter(Boolean).join(' ');
            drawWatermark();

            doc.font('Roboto-Bold').fontSize(10).fillColor('#334155')
                .text('Giáo xứ Tân Thái Sơn · Xứ đoàn Don Bosco');
            doc.moveDown(0.7);
            doc.font('Roboto-Bold').fontSize(14).fillColor('#0f172a')
                .text(`BẢNG ĐIỂM ${currentStudentName.toLocaleUpperCase('vi')}`, { align: 'center' });
            doc.moveDown(0.35);
            doc.font('Roboto').fontSize(9).fillColor('#334155')
                .text(`Niên khóa: ${academicYear}    MSTN: ${student.mstn || '-'}    Lớp: ${student.ten_lop || '-'}    Khối: ${student.ten_khoi || '-'}`);
            doc.moveDown(0.5);

            drawSectionTitle('BẢNG ĐIỂM TRUNG BÌNH');
            drawTable(
                ['Học tập', 'Chuyên cần', 'Kỷ luật', 'Điểm tổng'],
                [[
                    student.diem_hoc_tap,
                    student.diem_chuyen_can,
                    student.diem_ky_luat,
                    student.diem_tong
                ]],
                [1, 1, 1, 1]
            );

            drawSectionTitle('LỊCH SỬ ĐIỂM HỌC TẬP');
            const learningHistory = Array.isArray(student.learning_history)
                ? student.learning_history
                : [];
            drawTable(
                ['Bài kiểm tra', 'Ngày kiểm tra', 'Điểm'],
                learningHistory.length
                    ? learningHistory.map(item => [
                        `Bài ${item.exam}`,
                        formatDate(item.date),
                        item.score
                    ])
                    : [['Chưa có dữ liệu', '', '']],
                [1, 1, 1]
            );

            drawSectionTitle('TỔNG SỐ BUỔI ĐIỂM DANH');
            drawTable(
                ['Đi sớm', 'Đi trễ', 'Có mặt', 'Vắng không phép', 'Vắng có phép'],
                [[
                    student.early_count ?? 0,
                    student.late_count ?? 0,
                    student.present_count ?? 0,
                    student.unexcused_count ?? 0,
                    student.excused_count ?? 0
                ]],
                [1, 1, 1, 1.4, 1]
            );

            drawSectionTitle('ĐIỂM KỶ LUẬT THEO THÁNG');
            const disciplineByMonth = new Map(
                (Array.isArray(student.discipline_history) ? student.discipline_history : [])
                    .map(item => [Number(item.month), item.score])
            );
            const monthOrder = [
                ...Array.from({ length: 4 }, (_, month) => month + 9),
                ...Array.from({ length: 8 }, (_, month) => month + 1)
            ];
            const savedMonths = monthOrder.filter(month => disciplineByMonth.has(month));
            const academicYearMatch = /^(\d{4})-(\d{4})$/.exec(academicYear);
            drawTable(
                ['Tháng', 'Điểm kỷ luật'],
                savedMonths.length
                    ? savedMonths.map(month => [
                        `Tháng ${month} - ${month >= 9 ? academicYearMatch[1] : academicYearMatch[2]}`,
                        disciplineByMonth.get(month)
                    ])
                    : [['Chưa có dữ liệu', '']],
                [2, 1]
            );
        });
        doc.end();
    } catch (error) {
        doc.destroy();
        reject(error);
    }
});

module.exports = { createPersonalScorePdf };
