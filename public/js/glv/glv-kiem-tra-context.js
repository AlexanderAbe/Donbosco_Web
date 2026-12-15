(() => {
    const examSelector = document.getElementById('test-number');
    const mobileExamSelector = document.getElementById('test-number-mobile');
    const dateInput = document.getElementById('test-date');
    const mobileDateInput = document.getElementById('test-date-mobile');
    const desktopViewport = window.matchMedia('(min-width: 768px)');

    if (!examSelector || !mobileExamSelector || !dateInput || !mobileDateInput) return;

    examSelector.addEventListener('change', () => {
        dateInput.disabled = true;
    });

    mobileExamSelector.addEventListener('change', () => {
        examSelector.value = mobileExamSelector.value;
        examSelector.dispatchEvent(new Event('change', { bubbles: true }));
    });

    mobileDateInput.addEventListener('change', () => {
        document.dispatchEvent(new CustomEvent('exam-date-save', {
            detail: {
                date: mobileDateInput.value,
                exam: mobileExamSelector.value
            }
        }));
    });

    dateInput.addEventListener('change', () => {
        if (desktopViewport.matches) {
            document.dispatchEvent(new CustomEvent('exam-date-save', {
                detail: { date: dateInput.value, exam: examSelector.value }
            }));
        }
    });
})();
