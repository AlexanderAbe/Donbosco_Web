(() => {
    const dataElement = document.getElementById('relief-initial-data');
    if (!dataElement) return;

    const initialData = JSON.parse(dataElement.textContent || '{}');
    let records = initialData.records || [];
    let eligibleStudents = initialData.eligibleStudents || [];
    let selectedYearId = initialData.selectedYearId;
    let activeStatus = '';
    let activeDrawerId = null;
    let toastTimer;
    const selectedIds = new Set();
    const selectedStudentIds = new Set();
    const moneyFormat = new Intl.NumberFormat('vi-VN', {
        style: 'currency',
        currency: 'VND',
        maximumFractionDigits: 0
    });
    const one = selector => document.querySelector(selector);
    const all = selector => [...document.querySelectorAll(selector)];
    const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
    })[character]);
    const statusBadge = status => status === 'Đã duyệt'
        ? '<span class="inline-flex whitespace-nowrap rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">Đã duyệt</span>'
        : '<span class="inline-flex whitespace-nowrap rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-700">Chờ duyệt</span>';
    const percentageLabel = percentage => ({
        100: 'Miễn 100%',
        50: 'Giảm 50%',
        25: 'Giảm 25%'
    })[Number(percentage)] || `${percentage}%`;
    const getFilteredRecords = () => {
        const search = one('#relief-search').value.trim().toLocaleLowerCase('vi');
        const sector = one('#relief-sector').value.toLocaleLowerCase('vi');
        const percentage = one('#relief-percentage-filter').value;
        return records.filter(record => {
            const matchesStatus = !activeStatus || record.trang_thai === activeStatus;
            const searchable = [
                record.ten_thanh,
                record.ten_thieu_nhi,
                record.mstn,
                record.ten_lop,
                record.ten_khoi,
                record.ten_nganh,
                record.ly_do
            ].join(' ').toLocaleLowerCase('vi');
            const matchesSearch = !search || searchable.includes(search);
            const matchesSector = !sector
                || String(record.ten_nganh || '').toLocaleLowerCase('vi').includes(sector);
            const matchesPercentage = !percentage || Number(record.ty_le_mien_giam) === Number(percentage);
            return matchesStatus && matchesSearch && matchesSector && matchesPercentage;
        });
    };

    const normalizeStudentSearch = value => String(value ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/đ/g, 'd');

    const getFilteredEligibleStudents = searchTerm => {
        const sector = one('#relief-add-sector').value;
        const classId = one('#relief-add-class').value;
        const query = normalizeStudentSearch(searchTerm);
        return eligibleStudents.filter(student => {
            const studentSector = student.ten_nganh || student.ten_khoi || '';
            const matchesSector = !sector || studentSector === sector;
            const matchesClass = !classId || String(student.id_lop) === classId;
            const searchable = normalizeStudentSearch([
                student.ten_thieu_nhi,
                student.mstn,
                student.ten_lop,
                student.ten_nganh,
                student.ten_khoi
            ].join(' '));
            return matchesSector && matchesClass && searchable.includes(query);
        });
    };

    const renderStudentResults = () => {
        const searchInput = one('#relief-student-search');
        const hint = one('#relief-student-search-hint');
        const results = one('#relief-student-results');
        const resultList = one('#relief-student-result-list');
        const query = searchInput.value.trim();

        if (query.length < 2) {
            results.classList.add('hidden');
            hint.classList.remove('hidden');
            hint.textContent = query
                ? 'Nhập ít nhất 2 ký tự để tìm thiếu nhi.'
                : 'Chọn Ngành/Lớp để thu hẹp danh sách, sau đó nhập ít nhất 2 ký tự để tìm.';
            return;
        }

        const matches = getFilteredEligibleStudents(query);
        results.classList.remove('hidden');
        hint.classList.remove('hidden');
        if (!matches.length) {
            resultList.innerHTML = '<p class="px-3 py-3 text-sm text-slate-500">Không tìm thấy thiếu nhi phù hợp.</p>';
            hint.textContent = 'Thử từ khóa khác hoặc thay đổi bộ lọc Ngành/Lớp.';
            return;
        }

        const visibleMatches = matches.slice(0, 50);
        resultList.innerHTML = visibleMatches.map(student => `
            <button type="button" class="relief-student-option flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left hover:bg-red-50 focus:bg-red-50 focus:outline-none ${selectedStudentIds.has(String(student.id_tn)) ? 'bg-red-50/70' : ''}" role="option" aria-selected="${selectedStudentIds.has(String(student.id_tn))}" aria-pressed="${selectedStudentIds.has(String(student.id_tn))}" data-student-id="${student.id_tn}">
                <span class="min-w-0">
                    <span class="block truncate text-sm font-medium text-slate-900">${escapeHtml(student.ten_thieu_nhi)}</span>
                    <span class="mt-0.5 block truncate text-xs text-slate-500">${escapeHtml(student.mstn || 'Chưa có mã')} · ${escapeHtml(student.ten_nganh || student.ten_khoi || 'Chưa phân ngành')} · ${escapeHtml(student.ten_lop || 'Chưa xếp lớp')}</span>
                </span>
                <i class="fa-solid ${selectedStudentIds.has(String(student.id_tn)) ? 'fa-square-check text-red-800' : 'fa-square text-slate-400'}" aria-hidden="true"></i>
            </button>
        `).join('');
        hint.textContent = matches.length > visibleMatches.length
            ? `Có ${matches.length} kết quả; đang hiển thị 50 kết quả đầu tiên. Hãy nhập thêm để thu hẹp.`
            : `${matches.length} kết quả phù hợp.`;
    };

    const renderStudentFilters = () => {
        const sectorSelect = one('#relief-add-sector');
        const classSelect = one('#relief-add-class');
        const currentSector = sectorSelect.value;
        const currentClass = classSelect.value;
        const sectors = [...new Set(eligibleStudents.map(student =>
            student.ten_nganh || student.ten_khoi || ''
        ).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'vi'));

        sectorSelect.innerHTML = '<option value="">Tất cả Ngành</option>' + sectors.map(sector =>
            `<option value="${escapeHtml(sector)}">${escapeHtml(sector)}</option>`
        ).join('');
        sectorSelect.value = sectors.includes(currentSector) ? currentSector : '';

        const classes = new Map();
        eligibleStudents
            .filter(student => !sectorSelect.value
                || (student.ten_nganh || student.ten_khoi || '') === sectorSelect.value)
            .forEach(student => {
                classes.set(String(student.id_lop), {
                    name: student.ten_lop || 'Chưa xếp lớp',
                    sector: student.ten_nganh || student.ten_khoi || ''
                });
            });
        classSelect.innerHTML = '<option value="">Tất cả lớp</option>' + [...classes.entries()]
            .sort(([, first], [, second]) => first.name.localeCompare(second.name, 'vi'))
            .map(([id, classInfo]) => `<option value="${escapeHtml(id)}">${escapeHtml(classInfo.name)}${classInfo.sector ? ` · ${escapeHtml(classInfo.sector)}` : ''}</option>`)
            .join('');
        classSelect.value = classes.has(currentClass) ? currentClass : '';

        for (const id of selectedStudentIds) {
            if (!eligibleStudents.some(student => String(student.id_tn) === id)) {
                selectedStudentIds.delete(id);
            }
        }
        renderStudentResults();
    };

    const toggleEligibleStudent = id => {
        const studentId = String(id);
        if (selectedStudentIds.has(studentId)) selectedStudentIds.delete(studentId);
        else if (selectedStudentIds.size >= 100) {
            showToast('Mỗi lần chỉ có thể chọn tối đa 100 thiếu nhi.');
            return;
        } else selectedStudentIds.add(studentId);
        renderStudentResults();
    };

    const resetStudentPicker = () => {
        selectedStudentIds.clear();
        one('#relief-add-sector').value = '';
        one('#relief-add-class').value = '';
        one('#relief-student-search').value = '';
        renderStudentFilters();
    };

    const selectOptions = current => [100, 50, 25].map(percentage =>
        `<option value="${percentage}" ${Number(current) === percentage ? 'selected' : ''}>${percentageLabel(percentage)}</option>`
    ).join('');

    const renderDesktopRecord = record => `
        <tr class="${selectedIds.has(Number(record.id_mien_giam)) ? 'bg-red-50/70' : 'bg-white'} hover:bg-slate-50/70">
            <td class="px-4 py-4 align-top">
                <input type="checkbox" class="relief-row-checkbox h-4 w-4 rounded border-slate-300 accent-red-800 focus:ring-red-700/20" data-record-id="${record.id_mien_giam}" aria-label="Chọn hồ sơ ${escapeHtml(record.ten_thieu_nhi)}" ${selectedIds.has(Number(record.id_mien_giam)) ? 'checked' : ''}>
            </td>
            <td class="px-4 py-4">
                <button type="button" class="open-relief-details text-left font-semibold text-slate-900 hover:text-red-800" data-record-id="${record.id_mien_giam}">${escapeHtml(record.ten_thieu_nhi)}</button>
                <p class="mt-1 text-xs text-slate-500">${escapeHtml(record.mstn || 'Chưa có mã số')}</p>
            </td>
            <td class="px-4 py-4">
                <p class="font-medium text-slate-700">${escapeHtml(record.ten_lop || 'Chưa xếp lớp')}</p>
                <p class="mt-1 text-xs text-slate-500">${escapeHtml(record.ten_nganh || record.ten_khoi || 'Chưa phân ngành')}</p>
            </td>
            <td class="px-4 py-4">
                <select class="relief-inline-percentage rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-700 focus:border-red-700 focus:outline-none focus:ring-2 focus:ring-red-700/20" data-record-id="${record.id_mien_giam}" aria-label="Mức miễn giảm của ${escapeHtml(record.ten_thieu_nhi)}">${selectOptions(record.ty_le_mien_giam)}</select>
            </td>
            <td class="whitespace-nowrap px-4 py-4 font-semibold text-slate-900">${moneyFormat.format(Number(record.so_tien_ho_tro) || 0)}</td>
            <td class="px-4 py-4">
                <p class="max-w-50 truncate text-slate-600" title="${escapeHtml(record.ly_do)}">${escapeHtml(record.ly_do)}</p>
            </td>
            <td class="px-4 py-4">${statusBadge(record.trang_thai)}</td>
            <td class="px-4 py-4">
                <button type="button" class="open-relief-details whitespace-nowrap font-medium text-red-800 hover:text-red-900" data-record-id="${record.id_mien_giam}">Chi tiết</button>
            </td>
        </tr>`;

    const renderMobileRecord = record => `
        <article class="px-4 py-4 ${selectedIds.has(Number(record.id_mien_giam)) ? 'bg-red-50/70' : 'bg-white'}">
            <div class="flex items-start gap-3">
                <input type="checkbox" class="relief-row-checkbox mt-1 h-4 w-4 shrink-0 rounded border-slate-300 accent-red-800 focus:ring-red-700/20" data-record-id="${record.id_mien_giam}" aria-label="Chọn hồ sơ ${escapeHtml(record.ten_thieu_nhi)}" ${selectedIds.has(Number(record.id_mien_giam)) ? 'checked' : ''}>
                <div class="min-w-0 flex-1">
                    <div class="flex items-start justify-between gap-2">
                        <div class="min-w-0">
                            <button type="button" class="open-relief-details text-left font-semibold text-slate-900 hover:text-red-800" data-record-id="${record.id_mien_giam}">${escapeHtml(record.ten_thieu_nhi)}</button>
                            <p class="mt-0.5 text-xs text-slate-500">${escapeHtml(record.mstn || 'Chưa có mã số')}</p>
                        </div>
                        ${statusBadge(record.trang_thai)}
                    </div>
                    <p class="mt-3 text-sm text-slate-600">${escapeHtml(record.ten_lop || 'Chưa xếp lớp')} <span class="text-slate-400">·</span> ${escapeHtml(record.ten_nganh || record.ten_khoi || 'Chưa phân ngành')}</p>
                    <p class="mt-1 truncate text-sm text-slate-500" title="${escapeHtml(record.ly_do)}">${escapeHtml(record.ly_do)}</p>
                    <div class="mt-3 flex flex-wrap items-center justify-between gap-2">
                        <select class="relief-inline-percentage rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm text-slate-700 focus:border-red-700 focus:outline-none focus:ring-2 focus:ring-red-700/20" data-record-id="${record.id_mien_giam}" aria-label="Mức miễn giảm của ${escapeHtml(record.ten_thieu_nhi)}">${selectOptions(record.ty_le_mien_giam)}</select>
                        <span class="font-semibold text-slate-900">${moneyFormat.format(Number(record.so_tien_ho_tro) || 0)}</span>
                    </div>
                </div>
            </div>
        </article>`;

    const render = () => {
        const filteredRecords = getFilteredRecords();
        one('#relief-desktop-rows').innerHTML = filteredRecords.map(renderDesktopRecord).join('');
        one('#relief-mobile-rows').innerHTML = filteredRecords.map(renderMobileRecord).join('');
        one('#relief-empty').classList.toggle('hidden', filteredRecords.length > 0);
        one('#relief-bulk-bar').classList.toggle('hidden', selectedIds.size === 0);
        one('#relief-bulk-bar').classList.toggle('flex', selectedIds.size > 0);
        one('#selected-relief-count').textContent = selectedIds.size;

        const pending = records.filter(record => record.trang_thai === 'Chờ duyệt').length;
        const fullCount = records.filter(record => Number(record.ty_le_mien_giam) === 100).length;
        const partialCount = records.length - fullCount;
        const fund = records.reduce((sum, record) => sum + (Number(record.so_tien_ho_tro) || 0), 0);
        one('#kpi-total').textContent = `${records.length} em`;
        one('#kpi-pending').textContent = `Đang chờ duyệt: ${pending} em`;
        one('#kpi-distribution').textContent = `${fullCount} / ${partialCount}`;
        one('#kpi-fund').textContent = moneyFormat.format(fund);

        const counts = {
            '': records.length,
            'Chờ duyệt': pending,
            'Đã duyệt': records.length - pending
        };
        all('.relief-tab').forEach(tab => {
            const active = tab.dataset.status === activeStatus;
            tab.setAttribute('aria-selected', String(active));
            tab.className = active
                ? 'relief-tab whitespace-nowrap border-b-2 border-red-800 px-1 py-3 text-sm font-semibold text-red-800'
                : 'relief-tab whitespace-nowrap border-b-2 border-transparent px-1 py-3 text-sm font-medium text-slate-500 hover:text-slate-700';
            const count = tab.querySelector('.relief-tab-count');
            count.textContent = counts[tab.dataset.status] || 0;
            count.className = active
                ? 'relief-tab-count ml-1 rounded-full bg-red-50 px-2 py-0.5 text-xs text-red-800'
                : 'relief-tab-count ml-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600';
        });

        const visibleIds = new Set(filteredRecords.map(record => Number(record.id_mien_giam)));
        const selectedVisible = [...visibleIds].filter(id => selectedIds.has(id)).length;
        const selectAll = one('#select-all-relief');
        selectAll.checked = visibleIds.size > 0 && selectedVisible === visibleIds.size;
        selectAll.indeterminate = selectedVisible > 0 && selectedVisible < visibleIds.size;
        all('.relief-row-checkbox').forEach(checkbox => {
            checkbox.checked = selectedIds.has(Number(checkbox.dataset.recordId));
        });

        one('#open-relief-modal').disabled = eligibleStudents.length === 0;
    };

    const showToast = message => {
        const toast = one('#relief-toast');
        one('#relief-toast-message').textContent = message;
        toast.classList.remove('hidden');
        toast.classList.add('flex');
        clearTimeout(toastTimer);
        toastTimer = setTimeout(() => {
            toast.classList.add('hidden');
            toast.classList.remove('flex');
        }, 2600);
    };

    const send = async (url, body) => {
        const response = await fetch(url, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body)
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Không thể cập nhật hồ sơ.');
        return result;
    };

    const applyState = result => {
        if (Array.isArray(result.records)) records = result.records;
        if (Array.isArray(result.eligibleStudents)) eligibleStudents = result.eligibleStudents;
        renderStudentFilters();
        render();
    };

    const setSelected = (id, checked) => {
        if (checked) selectedIds.add(Number(id));
        else selectedIds.delete(Number(id));
        render();
    };

    const openModal = () => {
        one('#relief-create-form').reset();
        one('#relief-form-error').classList.add('hidden');
        resetStudentPicker();
        one('#relief-modal-backdrop').classList.remove('hidden');
        one('#relief-modal-backdrop').classList.add('flex');
        one('#relief-modal-backdrop').setAttribute('aria-hidden', 'false');
        one('#relief-student-search').focus();
    };
    const closeModal = () => {
        one('#relief-modal-backdrop').classList.add('hidden');
        one('#relief-modal-backdrop').classList.remove('flex');
        one('#relief-modal-backdrop').setAttribute('aria-hidden', 'true');
    };

    const closeDrawer = () => {
        one('#relief-drawer').classList.add('translate-x-full');
        one('#relief-drawer').setAttribute('aria-hidden', 'true');
        one('#relief-drawer-backdrop').classList.add('hidden');
        activeDrawerId = null;
    };

    const renderDetails = details => {
        const { record, guardians, siblings, history } = details;
        one('#relief-drawer-title').textContent = record.ten_thieu_nhi;
        one('#drawer-status-action').textContent = record.trang_thai === 'Đã duyệt'
            ? 'Chuyển về chờ duyệt'
            : 'Xác nhận duyệt';
        one('#drawer-status-action').className = record.trang_thai === 'Đã duyệt'
            ? 'rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50'
            : 'rounded-lg bg-red-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-900';
        one('#relief-drawer-content').innerHTML = `
            <div class="flex flex-wrap items-center gap-2">
                <span class="rounded-md bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-600">${escapeHtml(record.mstn || 'Chưa có mã số')}</span>
                ${statusBadge(record.trang_thai)}
            </div>
            <p class="mt-3 text-sm text-slate-600">${escapeHtml(record.ten_nganh || record.ten_khoi || 'Chưa phân ngành')} <span class="text-slate-400">·</span> ${escapeHtml(record.ten_lop || 'Chưa xếp lớp')}</p>
            <section class="mt-5 rounded-xl border border-red-100 bg-red-50/60 p-4">
                <h3 class="text-sm font-semibold text-slate-900">Tóm tắt tài chính</h3>
                <dl class="mt-3 space-y-2 text-sm">
                    <div class="flex justify-between gap-3"><dt class="text-slate-600">Mức giảm</dt><dd class="font-medium text-slate-900">${percentageLabel(record.ty_le_mien_giam)}</dd></div>
                    <div class="flex justify-between gap-3"><dt class="text-slate-600">Số tiền hỗ trợ</dt><dd class="font-semibold text-red-800">${moneyFormat.format(Number(record.so_tien_ho_tro) || 0)}</dd></div>
                    <div class="flex justify-between gap-3 border-t border-red-100 pt-2"><dt class="text-slate-600">Thực đóng còn lại</dt><dd class="font-semibold text-slate-900">${moneyFormat.format(Number(record.so_tien_con_lai) || 0)}</dd></div>
                </dl>
            </section>
            <section class="mt-5">
                <h3 class="text-sm font-semibold text-slate-900">Lý do xét duyệt</h3>
                <p class="mt-2 whitespace-pre-wrap text-sm leading-6 text-slate-600">${escapeHtml(record.ly_do)}</p>
            </section>
            <section class="mt-5">
                <h3 class="text-sm font-semibold text-slate-900">Anh chị em cùng sinh hoạt</h3>
                ${siblings.length ? `<ul class="mt-2 space-y-2">${siblings.map(sibling => `<li class="rounded-lg border border-slate-200 px-3 py-2 text-sm"><p class="font-medium text-slate-800">${escapeHtml(sibling.ten_thieu_nhi)}</p><p class="mt-0.5 text-xs text-slate-500">${escapeHtml(sibling.mstn || 'Chưa có mã số')} · ${escapeHtml(sibling.ten_khoi || '')} ${escapeHtml(sibling.ten_lop || '')}</p></li>`).join('')}</ul>` : '<p class="mt-2 text-sm text-slate-500">Chưa có thông tin anh chị em cùng sinh hoạt.</p>'}
            </section>
            <section class="mt-5">
                <h3 class="text-sm font-semibold text-slate-900">Số điện thoại phụ huynh</h3>
                ${guardians.length ? `<ul class="mt-2 space-y-2">${guardians.map(guardian => `<li class="flex justify-between gap-3 text-sm"><span class="text-slate-600">${escapeHtml(guardian.ten_ph || guardian.moi_quan_he || 'Phụ huynh')}</span><a class="font-medium text-red-800 hover:underline" href="tel:${escapeHtml(guardian.sdt || '')}">${escapeHtml(guardian.sdt || 'Chưa cập nhật')}</a></li>`).join('')}</ul>` : '<p class="mt-2 text-sm text-slate-500">Chưa cập nhật số điện thoại phụ huynh.</p>'}
            </section>
            <section class="mt-5">
                <h3 class="text-sm font-semibold text-slate-900">Lịch sử miễn giảm</h3>
                ${history.length ? `<ol class="mt-3 space-y-3 border-l border-slate-200 pl-4">${history.map(item => `<li class="relative"><span class="absolute -left-5.25 top-1 h-2.5 w-2.5 rounded-full bg-red-700 ring-4 ring-white"></span><p class="text-sm font-medium text-slate-800">${escapeHtml(item.hanh_dong)}</p><p class="mt-0.5 text-xs text-slate-500">${escapeHtml(item.nguoi_thuc_hien)} · ${escapeHtml(item.tao_luc)}</p><p class="mt-1 text-xs text-slate-600">${item.trang_thai_cu ? `${escapeHtml(item.trang_thai_cu)} → ${escapeHtml(item.trang_thai_moi)}` : escapeHtml(item.trang_thai_moi || '')} ${item.ty_le_moi ? `· ${escapeHtml(item.ty_le_moi)}%` : ''}</p>${item.ghi_chu ? `<p class="mt-1 text-xs text-slate-500">${escapeHtml(item.ghi_chu)}</p>` : ''}</li>`).join('')}</ol>` : '<p class="mt-2 text-sm text-slate-500">Chưa có lịch sử xét duyệt.</p>'}
            </section>
            <section class="mt-5">
                <div class="flex items-center justify-between gap-3">
                    <h3 class="text-sm font-semibold text-slate-900">Ghi chú nội bộ BĐH</h3>
                    <button type="button" id="save-relief-note" class="text-sm font-medium text-red-800 hover:text-red-900">Lưu ghi chú</button>
                </div>
                <textarea id="relief-internal-note" rows="3" maxlength="2000" placeholder="Ghi chú nội bộ..." class="mt-2 w-full resize-y rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700 placeholder:text-slate-500 focus:border-red-700 focus:outline-none focus:ring-2 focus:ring-red-700/20">${escapeHtml(record.ghi_chu_noi_bo || '')}</textarea>
            </section>
            <p class="mt-5 text-xs text-slate-400">Cập nhật lần cuối: ${escapeHtml(record.cap_nhat_luc || '—')}</p>`;
    };

    const openDrawer = async id => {
        activeDrawerId = Number(id);
        one('#relief-drawer-backdrop').classList.remove('hidden');
        one('#relief-drawer').classList.remove('translate-x-full');
        one('#relief-drawer').setAttribute('aria-hidden', 'false');
        one('#relief-drawer-content').innerHTML = '<div class="py-12 text-center text-sm text-slate-500">Đang tải hồ sơ...</div>';
        try {
            const response = await fetch(`/bdh/mien-giam-hoc-phi/api/${encodeURIComponent(id)}/details`, {
                credentials: 'same-origin'
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.error || 'Không thể tải chi tiết hồ sơ.');
            if (activeDrawerId !== Number(id)) return;
            renderDetails(result);
        } catch (error) {
            one('#relief-drawer-content').innerHTML = `<p class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">${escapeHtml(error.message)}</p>`;
        }
    };

    const refreshDrawer = async () => {
        if (activeDrawerId) await openDrawer(activeDrawerId);
    };

    const saveStatus = async (id, status, extra = {}) => {
        const result = await send(`/bdh/mien-giam-hoc-phi/api/${encodeURIComponent(id)}`, {
            yearId: selectedYearId,
            status,
            ...extra
        });
        applyState(result);
        showToast(status === 'Đã duyệt' ? 'Đã xác nhận duyệt hồ sơ.' : 'Đã chuyển hồ sơ về chờ duyệt.');
        return result;
    };

    const handleBulkUpdate = async payload => {
        const ids = [...selectedIds];
        if (!ids.length) return;
        const result = await send('/bdh/mien-giam-hoc-phi/api/bulk', {
            yearId: selectedYearId,
            reliefIds: ids,
            ...payload
        });
        applyState(result);
        selectedIds.clear();
        render();
        showToast(payload.status
            ? `Đã cập nhật trạng thái cho ${ids.length} hồ sơ.`
            : `Đã điều chỉnh mức giảm cho ${ids.length} hồ sơ.`);
    };

    all('.relief-tab').forEach(tab => tab.addEventListener('click', () => {
        activeStatus = tab.dataset.status;
        render();
    }));
    ['#relief-search', '#relief-sector', '#relief-percentage-filter'].forEach(selector => {
        one(selector).addEventListener(selector === '#relief-search' ? 'input' : 'change', render);
    });
    one('#relief-year').addEventListener('change', event => {
        const url = new URL(window.location.href);
        url.searchParams.set('nien_khoa', event.target.value);
        window.location.assign(url);
    });

    document.addEventListener('change', async event => {
        const checkbox = event.target.closest('.relief-row-checkbox');
        if (checkbox) {
            setSelected(checkbox.dataset.recordId, checkbox.checked);
            return;
        }
        const percentageSelect = event.target.closest('.relief-inline-percentage');
        if (percentageSelect) {
            percentageSelect.disabled = true;
            try {
                const result = await send(`/bdh/mien-giam-hoc-phi/api/${encodeURIComponent(percentageSelect.dataset.recordId)}`, {
                    yearId: selectedYearId,
                    percentage: Number(percentageSelect.value)
                });
                applyState(result);
                showToast('Đã cập nhật mức miễn giảm.');
                await refreshDrawer();
            } catch (error) {
                showToast(error.message);
                render();
            }
            return;
        }
        if (event.target.id === 'select-all-relief') {
            const filtered = getFilteredRecords();
            filtered.forEach(record => {
                if (event.target.checked) selectedIds.add(Number(record.id_mien_giam));
                else selectedIds.delete(Number(record.id_mien_giam));
            });
            render();
        }
        if (event.target.id === 'bulk-relief-percentage' && event.target.value) {
            const percentage = Number(event.target.value);
            event.target.value = '';
            try {
                await handleBulkUpdate({ percentage });
            } catch (error) {
                showToast(error.message);
            }
        }
        if (event.target.id === 'relief-add-sector') {
            renderStudentFilters();
        }
        if (event.target.id === 'relief-add-class') {
            renderStudentResults();
        }
    });

    document.addEventListener('input', event => {
        if (event.target.id !== 'relief-student-search') return;
        renderStudentResults();
    });

    document.addEventListener('click', async event => {
        const studentOption = event.target.closest('.relief-student-option');
        if (studentOption) {
            toggleEligibleStudent(studentOption.dataset.studentId);
            return;
        }
        const detailsButton = event.target.closest('.open-relief-details');
        if (detailsButton) {
            await openDrawer(detailsButton.dataset.recordId);
            return;
        }
        const statusButton = event.target.closest('[data-bulk-status]');
        if (statusButton) {
            try {
                await handleBulkUpdate({ status: statusButton.dataset.bulkStatus });
            } catch (error) {
                showToast(error.message);
            }
            return;
        }
        if (event.target.closest('#clear-relief-selection')) {
            selectedIds.clear();
            render();
            return;
        }
        if (event.target.closest('#open-relief-modal')) openModal();
        if (event.target.closest('#close-relief-modal, #cancel-relief-modal')) closeModal();
        if (event.target === one('#relief-modal-backdrop')) closeModal();
        if (event.target.closest('.close-relief-drawer') || event.target === one('#relief-drawer-backdrop')) closeDrawer();
        if (event.target.closest('#drawer-status-action') && activeDrawerId) {
            const record = records.find(item => Number(item.id_mien_giam) === activeDrawerId);
            if (!record) return;
            try {
                await saveStatus(activeDrawerId, record.trang_thai === 'Đã duyệt' ? 'Chờ duyệt' : 'Đã duyệt');
                await refreshDrawer();
            } catch (error) {
                showToast(error.message);
            }
        }
        if (event.target.closest('#save-relief-note') && activeDrawerId) {
            try {
                const result = await send(`/bdh/mien-giam-hoc-phi/api/${encodeURIComponent(activeDrawerId)}`, {
                    yearId: selectedYearId,
                    internalNote: one('#relief-internal-note').value
                });
                applyState(result);
                showToast('Đã lưu ghi chú nội bộ.');
                await refreshDrawer();
            } catch (error) {
                showToast(error.message);
            }
        }
        if (event.target.closest('#export-relief')) exportReport();
    });

    one('#relief-create-form').addEventListener('submit', async event => {
        event.preventDefault();
        const form = event.currentTarget;
        const submitButton = form.querySelector('[type="submit"]');
        const errorBox = one('#relief-form-error');
        const formData = new FormData(form);
        submitButton.disabled = true;
        errorBox.classList.add('hidden');
        if (!selectedStudentIds.size) {
            errorBox.textContent = 'Hãy tìm và chọn ít nhất một thiếu nhi trước khi lưu.';
            errorBox.classList.remove('hidden');
            one('#relief-student-search').focus();
            submitButton.disabled = false;
            return;
        }
        try {
            const result = await send('/bdh/mien-giam-hoc-phi/api', {
                yearId: selectedYearId,
                studentIds: [...selectedStudentIds].map(Number),
                percentage: Number(formData.get('percentage')),
                reason: formData.get('reason')
            });
            applyState(result);
            selectedIds.clear();
            form.reset();
            resetStudentPicker();
            closeModal();
            showToast(`Đã thêm ${result.createdCount} hồ sơ miễn giảm.`);
        } catch (error) {
            errorBox.textContent = error.message;
            errorBox.classList.remove('hidden');
        } finally {
            submitButton.disabled = false;
        }
    });

    const exportReport = () => {
        const rows = getFilteredRecords();
        const headers = ['Tên thiếu nhi', 'Mã thiếu nhi', 'Ngành', 'Lớp', 'Mức giảm', 'Số tiền hỗ trợ', 'Lý do', 'Trạng thái'];
        const safeCell = value => {
            const text = String(value ?? '');
            const protectedText = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
            return `"${protectedText.replace(/"/g, '""')}"`;
        };
        const lines = [
            headers.map(safeCell).join(','),
            ...rows.map(record => [
                record.ten_thieu_nhi,
                record.mstn,
                record.ten_nganh || record.ten_khoi,
                record.ten_lop,
                percentageLabel(record.ty_le_mien_giam),
                Number(record.so_tien_ho_tro) || 0,
                record.ly_do,
                record.trang_thai
            ].map(safeCell).join(','))
        ];
        const blob = new Blob(['\uFEFF', lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement('a');
        anchor.href = url;
        const year = one('#relief-year').selectedOptions[0]?.textContent || 'bao-cao';
        anchor.download = `mien-giam-hoc-phi-${year.replace(/[^A-Za-z0-9-]+/g, '-')}.csv`;
        anchor.click();
        URL.revokeObjectURL(url);
        showToast(`Đã xuất ${rows.length} hồ sơ.`);
    };

    document.addEventListener('keydown', event => {
        if (event.key !== 'Escape') return;
        if (!one('#relief-modal-backdrop').classList.contains('hidden')) closeModal();
        else if (activeDrawerId) closeDrawer();
    });

    renderStudentFilters();
    render();
})();
