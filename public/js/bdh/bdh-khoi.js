(function () {
  function openModal(id) {
    const modal = document.getElementById(id);
    if (!modal) return;
    modal.classList.add("is-open");
    document.body.style.overflow = "hidden";
  }

  function closeModal(modal) {
    if (!modal) return;
    modal.classList.remove("is-open");
    if (!document.querySelector(".khoi-modal.is-open")) {
      document.body.style.overflow = "";
    }
  }

  function initKhoiPage() {
    const page = document.getElementById("khoi-nganh-page");
    if (!page || page.dataset.initialized === "true") return;
    page.dataset.initialized = "true";

    document.addEventListener("click", function (event) {
      const openButton = event.target.closest("[data-open-modal]");
      if (openButton) {
        openModal(openButton.dataset.openModal);
        return;
      }

      const closeButton = event.target.closest("[data-close-modal]");
      if (closeButton) {
        closeModal(closeButton.closest(".khoi-modal"));
        return;
      }

      const khoiButton = event.target.closest(".khoi-settings");
      if (khoiButton) {
        document.getElementById("edit_id_khoi").value = khoiButton.dataset.id;
        document.getElementById("edit_stt").value = khoiButton.dataset.stt;
        document.getElementById("edit_ten_khoi").value = khoiButton.dataset.name;
        document.getElementById("edit_id_nganh").value = khoiButton.dataset.industry || "";
        document.getElementById("edit_is_bi_tich").checked = khoiButton.dataset.sacrament === "true";
        document.getElementById("edit_is_paused").checked = khoiButton.dataset.active !== "true";
        document.getElementById("edit_is_active").value = khoiButton.dataset.active === "true" ? "true" : "false";
        openModal("modalSuaKhoi");
        return;
      }

      const nganhButton = event.target.closest(".nganh-settings");
      if (nganhButton) {
        document.getElementById("edit_id_nganh_modal").value = nganhButton.dataset.id;
        document.getElementById("edit_ten_nganh").value = nganhButton.dataset.name;
        document.getElementById("edit_nganh_locked").checked = nganhButton.dataset.active !== "true";
        document.getElementById("edit_nganh_active").value = nganhButton.dataset.active === "true" ? "true" : "false";
        openModal("modalSuaNganh");
      }
    });

    document.querySelectorAll(".khoi-modal").forEach((modal) => {
      modal.addEventListener("click", function (event) {
        if (event.target === modal) closeModal(modal);
      });
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") {
        document.querySelectorAll(".khoi-modal.is-open").forEach(closeModal);
      }
    });

    const industryFilter = document.getElementById("industryFilter");
    industryFilter?.addEventListener("change", function () {
      let visibleCount = 0;
      page.querySelectorAll(".active-khoi-row").forEach((row) => {
        const visible = this.value === "all" || row.dataset.industry === this.value;
        row.classList.toggle("hidden", !visible);
        if (visible) visibleCount += 1;
      });
      document.getElementById("activeCount").textContent = visibleCount;
    });

    const inactiveToggle = document.getElementById("inactiveToggle");
    const inactiveKhoi = document.getElementById("inactiveKhoi");
    const inactiveChevron = document.getElementById("inactiveChevron");
    inactiveToggle?.addEventListener("click", function () {
      const opening = inactiveKhoi.classList.contains("hidden");
      inactiveKhoi.classList.toggle("hidden", !opening);
      inactiveToggle.setAttribute("aria-expanded", opening ? "true" : "false");
      inactiveChevron?.classList.toggle("rotate-180", opening);
    });

    page.querySelectorAll("form").forEach((form) => {
      form.addEventListener("submit", function () {
        const paused = document.getElementById("edit_is_paused");
        if (paused) {
          document.getElementById("edit_is_active").value = paused.checked ? "false" : "true";
        }
        const locked = document.getElementById("edit_nganh_locked");
        if (locked) {
          document.getElementById("edit_nganh_active").value = locked.checked ? "false" : "true";
        }
        sessionStorage.setItem("khoiScrollPosition", window.scrollY);
      });
    });

    const scrollPosition = sessionStorage.getItem("khoiScrollPosition");
    if (scrollPosition) {
      window.scrollTo(0, Number(scrollPosition));
      sessionStorage.removeItem("khoiScrollPosition");
    }

    const successToast = document.getElementById("khoiSuccessToast");
    if (successToast) {
      setTimeout(function () {
        successToast.classList.add("is-hidden");
      }, 3000);
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", initKhoiPage);
  } else {
    initKhoiPage();
  }
})();
