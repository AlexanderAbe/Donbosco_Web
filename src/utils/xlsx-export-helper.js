const XLSX = require('xlsx');

const MIME_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const slugify = value => String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, character => character === 'đ' ? 'd' : 'D')
    .replace(/[^A-Za-z0-9-]+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();

const sendXlsx = (res, workbook, fileName) => {
    const safeFileName = `${slugify(fileName) || 'export'}.xlsx`;
    const buffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    res.setHeader('Content-Type', MIME_TYPE);
    res.setHeader('Content-Disposition', `attachment; filename="${safeFileName}"`);
    return res.send(buffer);
};

const toNumberCell = value =>
    value === null || value === undefined || value === '' ? '' : Number(value);

module.exports = { sendXlsx, toNumberCell };
