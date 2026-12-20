const getAcademicMonths = academicYear => {
    const match = /^(\d{4})-(\d{4})$/.exec(String(academicYear ?? ''));
    if (!match || Number(match[2]) !== Number(match[1]) + 1) {
        throw new Error('Niên khóa không đúng định dạng năm-năm liên tiếp.');
    }

    const startYear = Number(match[1]);
    const endYear = Number(match[2]);
    return Array.from({ length: 12 }, (_, index) => {
        const month = (index + 8) % 12 + 1;
        return { month, year: month >= 9 ? startYear : endYear };
    });
};

module.exports = { getAcademicMonths };
