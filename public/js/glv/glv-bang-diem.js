(() => {
    // --- TÍCH HỢP WEBSOCKET CHO TRANG BẢNG ĐIỂM ---
    const scorePage = document.getElementById('score-page');
    const yearId = scorePage?.dataset.yearId;
    const scoreApiBase = scorePage?.dataset.apiBase || '/glv/bang-diem';
    const scoreRows = [...(scorePage?.querySelectorAll('[data-score-row]') || [])];
    const scoreCards = [...(scorePage?.querySelectorAll('[data-score-card]') || [])];
    const originalRowsByCard = new Map(scoreCards.map(card => [
        card,
        [...card.querySelectorAll('[data-score-row]')]
    ]));
    const retainedFilterButton = document.getElementById('filter-retained-students');
    const scoreRankingButton = document.getElementById('rank-student-scores');
    const scoreSubheader = document.getElementById('score-subheader');
    const scoreToolbarActions = document.getElementById('score-toolbar-actions');
    const retainedEmptyState = document.getElementById('score-retained-empty');
    const studentSearch = document.getElementById('score-student-search');
    let retainedFilterActive = false;
    let scoreRankingActive = false;

    const isRetained = row => [...row.querySelectorAll('[data-result-cell]')]
        .some(cell => cell.textContent.trim() === 'Ở lại lớp');
    const updateRetainedFilter = () => {
        scoreRows.forEach(row => {
            row.hidden = retainedFilterActive && !isRetained(row);
        });
        retainedFilterButton?.setAttribute('aria-pressed', String(retainedFilterActive));
        retainedFilterButton?.classList.toggle('is-active', retainedFilterActive);
        const mobileLabel = retainedFilterButton?.querySelector('[data-retained-filter-label-mobile]');
        const desktopLabel = retainedFilterButton?.querySelector('[data-retained-filter-label-desktop]');
        if (mobileLabel) mobileLabel.textContent = retainedFilterActive ? 'Bỏ lọc' : 'Ở lại';
        if (desktopLabel) desktopLabel.textContent = retainedFilterActive ? 'Hiện tất cả' : 'Lọc ở lại';

        if (retainedEmptyState) {
            const searchMatches = scoreRows.filter(row => !row.classList.contains('search-hidden'));
            const retainedMatches = searchMatches.some(isRetained);
            retainedEmptyState.hidden = !retainedFilterActive
                || !searchMatches.length
                || retainedMatches;
        }
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    const updateScoreRanking = () => {
        let sortOrder = 0;
        scoreCards.forEach(card => {
            const originalRows = originalRowsByCard.get(card) || [];
            const originalPositions = new Map(originalRows.map((row, index) => [row, index]));
            const orderedRows = scoreRankingActive
                ? [...originalRows].sort((first, second) => {
                    const firstScore = Number(first.dataset.totalScore);
                    const secondScore = Number(second.dataset.totalScore);
                    const firstHasScore = first.dataset.totalScore !== '' && Number.isFinite(firstScore);
                    const secondHasScore = second.dataset.totalScore !== '' && Number.isFinite(secondScore);
                    if (firstHasScore !== secondHasScore) return firstHasScore ? -1 : 1;
                    if (firstHasScore && firstScore !== secondScore) return secondScore - firstScore;
                    return originalPositions.get(first) - originalPositions.get(second);
                })
                : originalRows;
            const tbody = card.querySelector('tbody');
            let previousScore = null;
            let previousRank = 0;

            orderedRows.forEach((row, index) => {
                if (tbody) tbody.append(row);
                row.dataset.scoreSortOrder = String(sortOrder++);
                let rank = String(originalPositions.get(row) + 1);
                if (scoreRankingActive) {
                    const score = row.dataset.totalScore === '' ? null : Number(row.dataset.totalScore);
                    if (score === null || !Number.isFinite(score)) {
                        rank = '-';
                    } else {
                        if (score !== previousScore) previousRank = index + 1;
                        rank = String(previousRank);
                        previousScore = score;
                    }
                }
                row.querySelectorAll('[data-score-student-number]').forEach(number => {
                    number.textContent = rank;
                });
            });
        });
        scoreRankingButton?.setAttribute('aria-pressed', String(scoreRankingActive));
        scoreRankingButton?.classList.toggle('is-active', scoreRankingActive);
        const mobileLabel = scoreRankingButton?.querySelector('[data-score-ranking-label-mobile]');
        const desktopLabel = scoreRankingButton?.querySelector('[data-score-ranking-label-desktop]');
        if (mobileLabel) mobileLabel.textContent = scoreRankingActive ? 'Bỏ hạng' : 'Xếp hạng';
        if (desktopLabel) desktopLabel.textContent = scoreRankingActive ? 'Bỏ xếp hạng' : 'Xếp hạng điểm';
        document.dispatchEvent(new Event('pagination:refresh'));
    };

    retainedFilterButton?.addEventListener('click', () => {
        retainedFilterActive = !retainedFilterActive;
        updateRetainedFilter();
    });
    studentSearch?.addEventListener('input', () => {
        if (retainedFilterActive) updateRetainedFilter();
    });
    scoreRankingButton?.addEventListener('click', () => {
        scoreRankingActive = !scoreRankingActive;
        updateScoreRanking();
    });
    let previousScrollY = window.scrollY;
    let scrollDirection = 0;
    let distanceInScrollDirection = 0;
    let pendingDirectionDelta = 0;
    let scrollUpdateScheduled = false;
    window.addEventListener('scroll', () => {
        if (scrollUpdateScheduled) return;
        scrollUpdateScheduled = true;
        window.requestAnimationFrame(() => {
            const currentScrollY = window.scrollY;
            const scrollDelta = currentScrollY - previousScrollY;
            const toolbarHasFocus = scoreToolbarActions?.contains(document.activeElement);
            const currentScrollDirection = Math.sign(scrollDelta);

            if (currentScrollY <= 120 || toolbarHasFocus) {
                scoreSubheader?.classList.remove('is-toolbar-collapsed');
                scrollDirection = 0;
                distanceInScrollDirection = 0;
                pendingDirectionDelta = 0;
            } else if (currentScrollDirection !== 0) {
                if (scrollDirection === 0) {
                    scrollDirection = currentScrollDirection;
                }

                if (currentScrollDirection === scrollDirection) {
                    pendingDirectionDelta = 0;
                    distanceInScrollDirection += Math.abs(scrollDelta);
                } else {
                    pendingDirectionDelta += Math.abs(scrollDelta);
                    if (pendingDirectionDelta >= 48) {
                        scrollDirection = currentScrollDirection;
                        distanceInScrollDirection = pendingDirectionDelta;
                        pendingDirectionDelta = 0;
                    }
                }

                if (
                    scrollDirection > 0
                    && !scoreSubheader?.classList.contains('is-toolbar-collapsed')
                    && distanceInScrollDirection >= 96
                ) {
                    scoreSubheader?.classList.add('is-toolbar-collapsed');
                    distanceInScrollDirection = 0;
                } else if (
                    scrollDirection < 0
                    && scoreSubheader?.classList.contains('is-toolbar-collapsed')
                    && distanceInScrollDirection >= 96
                ) {
                    scoreSubheader?.classList.remove('is-toolbar-collapsed');
                    distanceInScrollDirection = 0;
                }
            }

            previousScrollY = currentScrollY;
            scrollUpdateScheduled = false;
        });
    }, { passive: true });
    scoreToolbarActions?.addEventListener('focusin', () => {
        scoreSubheader?.classList.remove('is-toolbar-collapsed');
        scrollDirection = 0;
        distanceInScrollDirection = 0;
        pendingDirectionDelta = 0;
    });
    
    if (yearId) {
        const socket = io();
        
        // 1. Tham gia vào phòng riêng theo niên khóa
        socket.emit('join_room', `bang_diem_${yearId}`);

        let refreshTimer;
        let refreshRequest;
        socket.on('bang_diem_scores_updated', (data) => {
            if (String(data.yearId) !== String(yearId)) return;
            window.clearTimeout(refreshTimer);
            refreshTimer = window.setTimeout(async () => {
                if (refreshRequest) refreshRequest.abort();
                refreshRequest = new AbortController();
                try {
                    const response = await fetch(
                        `${scoreApiBase}/realtime-data?yearId=${encodeURIComponent(yearId)}`,
                        { signal: refreshRequest.signal }
                    );
                    const result = await response.json();
                    if (!response.ok) throw new Error(result.error || 'Không thể cập nhật bảng điểm.');

                    result.scores.forEach(student => {
                        const row = document.querySelector(
                            `tr[data-score-row][data-student-id="${student.id_tn}"][data-class-id="${student.id_lop}"]`
                        );
                        if (!row) return;

                        const scoreFields = {
                            learning: student.diem_hoc_tap,
                            attendance: student.diem_chuyen_can,
                            discipline: student.diem_ky_luat,
                            total: student.diem_tong
                        };
                        Object.entries(scoreFields).forEach(([field, value]) => {
                            row.dataset[`${field}Score`] = value ?? '';
                            const cells = row.querySelectorAll(`[data-score-field="${field}"]`);
                            const displayValue = value ?? '-';
                            cells.forEach(cell => {
                                const valueElement = cell.querySelector('.score-mobile-metric-value')
                                    || (field === 'total' ? cell.querySelector('strong') : null);
                                if (valueElement) {
                                    valueElement.textContent = displayValue;
                                } else {
                                    cell.textContent = displayValue;
                                }
                            });
                        });

                        const resultCells = row.querySelectorAll('[data-result-cell]');
                        if (resultCells.length) {
                            const result = student.tinh_trang || '-';
                            const isInactive = result !== 'Đang học' && result !== 'Lên lớp';
                            resultCells.forEach(resultCell => {
                                resultCell.textContent = result;
                                resultCell.classList.toggle('is-inactive', isInactive);
                            });
                        }
                        row.classList.add('bg-green-50', 'transition-colors');
                        window.setTimeout(() => row.classList.remove('bg-green-50'), 1000);
                    });
                    if (scoreRankingActive) updateScoreRanking();
                    if (retainedFilterActive) updateRetainedFilter();
                } catch (error) {
                    if (error.name !== 'AbortError') {
                        console.error('Không thể đồng bộ bảng điểm thời gian thực:', error);
                    }
                }
            }, 100);
        });

        // Lắng nghe sự kiện cập nhật kết quả từ các máy khác trong hệ thống
        socket.on('bang_diem_result_updated', (data) => {
            const { idTn, result } = data;
            
            // Tìm hàng (row) của thiếu nhi tương ứng
            const row = document.querySelector(`tr[data-student-id="${idTn}"]`);
            if (row) {
                // Cập nhật giá trị hiển thị ở ô kết quả
                row.querySelectorAll('[data-result-cell]').forEach(cell => {
                    cell.textContent = result;
                    cell.classList.remove('is-inactive');

                    // Hiệu ứng nháy xanh nhẹ nhận biết dữ liệu thay đổi từ xa
                    cell.classList.add('bg-green-100', 'transition-colors');
                    setTimeout(() => cell.classList.remove('bg-green-100'), 1000);
                });

                // Cập nhật luôn giá trị trong thẻ <select> (nếu ô đó đang không bị focus)
                row.querySelectorAll('[data-result-select]').forEach(select => {
                    if (document.activeElement !== select) {
                        select.value = result;
                    }
                });
                if (retainedFilterActive) updateRetainedFilter();
            }
        });
    }
    // ---------------------------------------------

    const exportModal = document.getElementById('score-export-modal');
    const openExportButton = document.getElementById('open-score-export');
    if (exportModal && openExportButton) {
        openExportButton.addEventListener('click', () => exportModal.showModal());
        exportModal.querySelectorAll('[data-close-score-export]').forEach(button => {
            button.addEventListener('click', () => exportModal.close());
        });
        const confirmExportButton = document.getElementById('confirm-score-export');
        const downloadPdf = async (url, fallbackMessage, defaultFileName, payload) => {
            const response = await fetch(url, payload ? {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            } : undefined);
            const contentType = response.headers.get('content-type') || '';
            if (!response.ok) {
                let message = fallbackMessage;
                if (contentType.includes('application/json')) {
                    const data = await response.json();
                    message = data.error || message;
                } else {
                    message = (await response.text()) || message;
                }
                throw new Error(message);
            }
            if (!contentType.includes('application/pdf')) {
                throw new Error(fallbackMessage);
            }

            const blob = await response.blob();
            if (!blob.size) throw new Error(fallbackMessage);
            const fileName = response.headers.get('content-disposition')
                ?.match(/filename="([^"]+)"/i)?.[1] || defaultFileName;
            const objectUrl = URL.createObjectURL(blob);
            const downloadLink = document.createElement('a');
            downloadLink.href = objectUrl;
            downloadLink.download = fileName;
            document.body.appendChild(downloadLink);
            downloadLink.click();
            downloadLink.remove();
            window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
        };

        confirmExportButton?.addEventListener('click', async () => {
            const selectedTab = exportModal.querySelector('[data-score-export-tab][aria-selected="true"]');
            const isPersonalExport = selectedTab?.dataset.scoreExportTab === 'score-export-student-panel';
            const isCommunicationSlip = selectedTab?.dataset.scoreExportTab
                === 'score-export-communication-panel';
            const selectedStudents = isPersonalExport
                ? [...exportModal.querySelectorAll('[data-score-student-option]:checked')]
                    .map(input => ({ id_tn: Number(input.value), id_lop: Number(input.dataset.classId) }))
                : [];
            if (isPersonalExport && !selectedStudents.length) {
                window.alert('Vui lòng chọn ít nhất một thiếu nhi để xuất file.');
                return;
            }

            const communicationMonth = document.getElementById('communication-slip-month')?.value;
            if (isCommunicationSlip && !communicationMonth) {
                window.alert('Vui lòng chọn tháng để xuất phiếu liên lạc.');
                return;
            }

            exportModal.close();
            confirmExportButton.disabled = true;
            try {
                if (isCommunicationSlip) {
                    await downloadPdf(
                        `${scoreApiBase}/communication-slips/pdf?month=${encodeURIComponent(communicationMonth)}`,
                        'Không thể xuất PDF phiếu liên lạc.',
                        `Phieu_Lien_Lac_Thang_${communicationMonth}.pdf`
                    );
                } else if (isPersonalExport) {
                    await downloadPdf(
                        `${scoreApiBase}/export-personal-pdf`,
                        'Không thể xuất PDF bảng điểm cá nhân.',
                        'Bang_Diem_Ca_Nhan.pdf',
                        { students: selectedStudents }
                    );
                } else {
                    await window.downloadXlsx(
                        `${scoreApiBase}/export`,
                        { scope: 'class' },
                        'Không thể xuất file bảng điểm.'
                    );
                }
            } catch (error) {
                window.alert(error.message || (isPersonalExport || isCommunicationSlip
                    ? 'Không thể xuất file PDF.'
                    : 'Không thể xuất file bảng điểm.'));
            } finally {
                confirmExportButton.disabled = false;
            }
        });

        const multiselect = document.getElementById('score-student-multiselect');
        const multiselectToggle = document.getElementById('score-student-multiselect-toggle');
        const multiselectOptions = document.getElementById('score-student-multiselect-options');
        const multiselectLabel = document.getElementById('score-student-multiselect-label');
        const studentSearch = document.getElementById('score-export-student-search');
        const studentOptionList = document.getElementById('score-student-option-list');
        const noStudentResults = document.getElementById('score-student-no-results');
        if (
            multiselect &&
            multiselectToggle &&
            multiselectOptions &&
            multiselectLabel &&
            studentSearch &&
            studentOptionList &&
            noStudentResults
        ) {
            const studentOptions = [...studentOptionList.querySelectorAll('.score-student-option')];
            const normalizeName = value => String(value || '')
                .normalize('NFD')
                .replace(/[\u0300-\u036f]/g, '')
                .toLocaleLowerCase('vi')
                .trim();
            const updateSelectedCount = () => {
                const selectedCount = studentOptionList.querySelectorAll('[data-score-student-option]:checked').length;
                multiselectLabel.textContent = selectedCount
                    ? `Đã chọn ${selectedCount} trên ${studentOptions.length} người`
                    : 'Chọn thiếu nhi';
            };
            const updateStudentOptions = () => {
                const keyword = normalizeName(studentSearch.value);
                let visibleCount = 0;
                studentOptions
                    .sort((first, second) => {
                        const firstSelected = first.querySelector('[data-score-student-option]').checked;
                        const secondSelected = second.querySelector('[data-score-student-option]').checked;
                        return Number(secondSelected) - Number(firstSelected);
                    })
                    .forEach(option => {
                        const matches = normalizeName(option.dataset.studentName).includes(keyword);
                        option.hidden = !matches;
                        if (matches) visibleCount += 1;
                        studentOptionList.appendChild(option);
                    });
                noStudentResults.hidden = visibleCount > 0;
            };
            const closeOptions = () => {
                multiselectOptions.hidden = true;
                multiselectToggle.setAttribute('aria-expanded', 'false');
            };

            multiselectToggle.addEventListener('click', () => {
                const isOpening = multiselectOptions.hidden;
                multiselectOptions.hidden = !isOpening;
                multiselectToggle.setAttribute('aria-expanded', String(isOpening));
                if (isOpening) studentSearch.focus();
            });
            multiselect.querySelectorAll('[data-score-student-option]').forEach(option => {
                option.addEventListener('change', () => {
                    updateSelectedCount();
                    updateStudentOptions();
                });
            });
            studentSearch.addEventListener('input', updateStudentOptions);
            exportModal.addEventListener('click', event => {
                if (!multiselect.contains(event.target)) closeOptions();
            });
            multiselect.addEventListener('keydown', event => {
                if (event.key === 'Escape') closeOptions();
            });
            updateSelectedCount();
        }

        const tabs = [...exportModal.querySelectorAll('[data-score-export-tab]')];
        tabs.forEach(tab => {
            tab.addEventListener('click', () => {
                tabs.forEach(item => {
                    const isActive = item === tab;
                    item.classList.toggle('is-active', isActive);
                    item.setAttribute('aria-selected', String(isActive));
                    item.tabIndex = isActive ? 0 : -1;
                    exportModal.querySelector(`#${item.dataset.scoreExportTab}`).hidden = !isActive;
                });
            });
        });
    }

    document.querySelectorAll('[data-result-save]').forEach(button => {
        button.addEventListener('click', async () => {
            const studentId = button.dataset.studentId;
            const select = button.closest('td')?.querySelector('[data-result-select]');
            if (!studentId || !select) return;
            button.disabled = true;
            try {
                const response = await fetch(`${scoreApiBase}/${studentId}/update-result`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ yearId, ket_qua: select.value })
                });
                const data = await response.json();
                if (!response.ok) throw new Error(data.error || 'Không thể cập nhật kết quả.');
                
                const row = button.closest('tr');
                if (!row) return;
                row.querySelectorAll('[data-result-cell]').forEach(cell => {
                    cell.textContent = select.value;
                    cell.classList.remove('is-inactive');
                });
                if (retainedFilterActive) updateRetainedFilter();
            } catch (error) {
                window.alert(error.message);
            } finally {
                button.disabled = false;
            }
        });
    });
})();