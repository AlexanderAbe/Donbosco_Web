(() => {
    document.querySelectorAll('[data-drag-scroll]').forEach(scrollContainer => {
        let dragStartX = 0;
        let dragStartScrollLeft = 0;

        const stopDragging = event => {
            if (!scrollContainer.hasPointerCapture(event.pointerId)) return;
            scrollContainer.releasePointerCapture(event.pointerId);
            scrollContainer.classList.remove('is-dragging');
        };

        scrollContainer.addEventListener('pointerdown', event => {
            if (event.pointerType !== 'mouse' || event.button !== 0
                || !event.target.closest('thead th')
                || event.target.closest('input, button, select, textarea, a, [contenteditable="true"]')) return;
            dragStartX = event.clientX;
            dragStartScrollLeft = scrollContainer.scrollLeft;
            event.preventDefault();
            scrollContainer.setPointerCapture(event.pointerId);
        });
        scrollContainer.addEventListener('pointermove', event => {
            if (!scrollContainer.hasPointerCapture(event.pointerId)) return;
            const distance = event.clientX - dragStartX;
            if (Math.abs(distance) > 2) scrollContainer.classList.add('is-dragging');
            scrollContainer.scrollLeft = dragStartScrollLeft - distance;
        });
        scrollContainer.addEventListener('pointerup', stopDragging);
        scrollContainer.addEventListener('pointercancel', stopDragging);
        scrollContainer.addEventListener('lostpointercapture', () => {
            scrollContainer.classList.remove('is-dragging');
        });
        scrollContainer.addEventListener('wheel', event => {
            if (!event.shiftKey || Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
            scrollContainer.scrollLeft += event.deltaY;
            event.preventDefault();
        }, { passive: false });
    });
})();
