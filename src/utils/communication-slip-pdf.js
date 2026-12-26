const path = require('path');

const percentOf = (value, total) => value * total / 100;
const hasValue = value => value !== null && value !== undefined && value !== '';

const formatScore = value => hasValue(value) ? String(Number(value)) : '';

const writeCommunicationSlipPdf = (doc, data) => {
    const pageWidth = doc.page.width;
    const pageHeight = doc.page.height;
    const pageScale = pageHeight / (297 * 72 / 25.4);
    const mmToPt = value => value * 72 / 25.4 * pageScale;
    const backgroundPath = path.join(__dirname, '../../public/imgs/phieu-lien-lac.png');
    const fontsPath = path.join(__dirname, '../../public/fonts');
    const date = new Date();
    const printDate = {
        day: String(date.getDate()),
        month: String(date.getMonth() + 1),
        year: String(date.getFullYear())
    };

    doc.registerFont('Roboto', path.join(fontsPath, 'Roboto-Regular.ttf'));
    doc.registerFont('Roboto-Bold', path.join(fontsPath, 'Roboto-Bold.ttf'));

    const drawText = (
        text,
        x,
        y,
        width,
        fontSize,
        font = 'Roboto',
        align = 'left',
        italic = false,
        singleLine = false,
        color = '#111'
    ) => {
        if (!hasValue(text)) return;
        doc.font(font).fontSize(fontSize).fillColor(color);
        doc.text(String(text), x, y, {
            width,
            align,
            ...(italic ? { oblique: true } : {}),
            ...(singleLine ? { lineBreak: false } : {})
        });
    };

    data.students.forEach((student, index) => {
        if (index > 0) doc.addPage({ size: 'A5', margin: 0 });

        doc.image(backgroundPath, 0, 0, { width: pageWidth, height: pageHeight });

        const yearX = percentOf(50, pageWidth);
        const yearY = percentOf(14, pageHeight);
        const yearWidth = percentOf(18, pageWidth);
        const yearFontSize = mmToPt(5);
        drawText(
            data.academicYear,
            yearX,
            yearY,
            yearWidth,
            yearFontSize,
            'Times-Italic',
            'center'
        );

        drawText(
            [student.ten_thanh, student.ho_va_ten_lot, student.ten].filter(Boolean).join(' '),
            percentOf(37, pageWidth),
            percentOf(16.2, pageHeight),
            percentOf(58, pageWidth),
            mmToPt(5.5),
            'Roboto-Bold',
            'left',
            false,
            false,
            '#2563EB'
        );
        drawText(
            student.ten_lop,
            percentOf(19.9, pageWidth),
            percentOf(18.8, pageHeight),
            percentOf(20, pageWidth),
            mmToPt(5.5),
            'Roboto-Bold',
            'left',
            false,
            false,
            '#2563EB'
        );
        drawText(
            student.mstn,
            percentOf(53, pageWidth),
            percentOf(18.85, pageHeight),
            percentOf(33, pageWidth),
            mmToPt(5.5),
            'Roboto-Bold',
            'left',
            false,
            false,
            '#2563EB'
        );
        drawText(
            student.truong_khoi,
            percentOf(44.5, pageWidth),
            percentOf(21.6, pageHeight),
            percentOf(49, pageWidth),
            mmToPt(5.5),
            'Roboto-Bold',
            'left',
            true
        );
        const classGlvs = Array.isArray(student.glv_phu_trach)
            ? student.glv_phu_trach
            : hasValue(student.glv_phu_trach) ? [student.glv_phu_trach] : [];
        const glvListTop = percentOf(26.5, pageHeight);
        const glvListBottom = percentOf(48.5, pageHeight);
        const glvRowCount = 9;
        const glvLineHeight = Math.min(mmToPt(7), (glvListBottom - glvListTop) / glvRowCount);
        const glvEntryCount = Math.max(glvRowCount, classGlvs.length);
        const glvColumnCount = Math.ceil(glvEntryCount / glvRowCount);
        const glvColumnGap = 2;
        const glvColumnWidth = (84 - glvColumnGap * (glvColumnCount - 1)) / glvColumnCount;
        Array.from({ length: glvEntryCount }, (_, index) => {
            const column = Math.floor(index / glvRowCount);
            const row = index % glvRowCount;
            const text = `${index + 1}. ${classGlvs[index] || ''}`;
            const columnWidth = percentOf(glvColumnWidth, pageWidth);
            const baseFontSize = Math.min(mmToPt(5.5), glvLineHeight * 0.75);
            doc.font('Roboto-Bold').fontSize(baseFontSize);
            const fontSize = Math.min(
                baseFontSize,
                baseFontSize * columnWidth / doc.widthOfString(text)
            );
            drawText(
                text,
                percentOf(8.5 + column * (glvColumnWidth + glvColumnGap), pageWidth),
                glvListTop + glvLineHeight * row,
                columnWidth,
                fontSize,
                'Roboto-Bold',
                'left',
                true,
                true
            );
        });

        drawText(
            `Sinh hoạt giáo lý tháng ${String(data.month).padStart(2, '0')}/${data.monthYear}`,
            percentOf(8.5, pageWidth),
            percentOf(48.2, pageHeight),
            percentOf(66, pageWidth),
            mmToPt(5.5),
            'Roboto-Bold',
            'center',
            false,
            true,
            '#B22222'
        );

        const scoreFontSize = mmToPt(5.5);
        const scoreWidth = percentOf(11, pageWidth);
        const scoreY = percentOf(59, pageHeight) - scoreFontSize * 1.15 / 2;
        const learningScores = Array.isArray(student.diem_gl_cac_bai)
            ? student.diem_gl_cac_bai.filter(hasValue)
            : hasValue(student.diem_gl) ? [student.diem_gl] : [];
        const learningCellTop = percentOf(58, pageHeight);
        const learningCellBottom = percentOf(69, pageHeight);
        if (learningScores.length) {
            const lineHeight = Math.min(
                (learningCellBottom - learningCellTop) / learningScores.length,
                scoreFontSize * 1.5
            );
            const learningFontSize = Math.min(scoreFontSize, lineHeight * 0.85);
            learningScores.forEach((score, index) => {
                drawText(
                    formatScore(score),
                    percentOf(14.5, pageWidth) - scoreWidth / 2,
                    learningCellTop + lineHeight * index,
                    scoreWidth,
                    learningFontSize,
                    'Roboto-Bold',
                    'center',
                    false,
                    false,
                    '#B22222'
                );
            });
        }
        [
            ['diem_kl', 26.5],
            ['diem_cc', 40.8]
        ].forEach(([field, center]) => {
            drawText(
                formatScore(student[field]),
                percentOf(center, pageWidth) - scoreWidth / 2,
                scoreY,
                scoreWidth,
                scoreFontSize,
                'Roboto-Bold',
                'center',
                false,
                false,
                '#B22222'
            );
        });

        const scoreParts = [student.diem_gl, student.diem_kl, student.diem_cc].map(Number);
        if (
            [student.diem_gl, student.diem_kl, student.diem_cc].every(hasValue)
            && scoreParts.every(Number.isFinite)
        ) {
            const result = Math.round(((scoreParts[0] + scoreParts[1] * 2 + scoreParts[2] * 3) / 6) * 100) / 100;
            drawText(
                formatScore(result),
                percentOf(55.2, pageWidth) - scoreWidth / 2,
                scoreY,
                scoreWidth,
                scoreFontSize,
                'Roboto-Bold',
                'center',
                false,
                false,
                '#B22222'
            );
        }

        if (hasValue(student.luu_y)) {
            const noteX = percentOf(62.5, pageWidth);
            const noteY = percentOf(56.5, pageHeight);
            const noteWidth = percentOf(34, pageWidth);
            const noteHeight = percentOf(13.5, pageHeight);
            const padding = mmToPt(1);
            doc.save();
            doc.rect(noteX, noteY, noteWidth, noteHeight).clip();
            doc.font('Roboto').fontSize(mmToPt(5.5)).fillColor('#111');
            doc.text(String(student.luu_y), noteX + padding, noteY + padding, {
                width: noteWidth - padding * 2,
                height: noteHeight - padding * 2
            });
            doc.restore();
        }

        const dateFontSize = mmToPt(4.5);
        const dateY = percentOf(74.6, pageHeight);
        [
            [printDate.day, 23, 4],
            [printDate.month, 34.5, 4],
            [printDate.year, 43.5, 8],
        ].forEach(([value, left, width]) => {
            drawText(
                value,
                percentOf(left, pageWidth),
                dateY,
                percentOf(width, pageWidth),
                dateFontSize,
                'Roboto',
                'center'
            );
        });
    });
};

module.exports = writeCommunicationSlipPdf;
