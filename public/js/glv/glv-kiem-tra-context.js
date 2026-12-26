(() => {
    const examSelector = document.getElementById('test-number');
    const mobileExamSelector = document.getElementById('test-number-mobile');

    if (!examSelector || !mobileExamSelector) return;

    mobileExamSelector.addEventListener('change', () => {
        examSelector.value = mobileExamSelector.value;
        examSelector.dispatchEvent(new Event('change', { bubbles: true }));
    });
})();
