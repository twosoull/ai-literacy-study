(() => {
  "use strict";

  const lessons = [...window.STUDY_LESSONS].sort((a, b) => a.id - b.id);
  const pagesByLesson = window.STUDY_PDF_PAGES;
  const allQuestions = lessons.flatMap(lesson => lesson.questions.map((question, i) => ({
    ...question, id: `${lesson.id}-${i + 1}`, lesson: lesson.id, number: i + 1
  })));
  const questionById = new Map(allQuestions.map(q => [q.id, q]));
  const main = document.querySelector("main");
  const status = document.querySelector("#status");
  const navLinks = [...document.querySelectorAll("[data-nav]")];
  const markerKey = "ai-literacy-marks-v1";
  const pageSize = 6;
  const examScope = "https://www.knou.ac.kr/bbs/knou/51/283850/download.do";
  const memoryPdfs = new Map();
  const bundledPdfs = new Map();

  const practice = { lesson: 0, onlyChecked: false, page: 0, choices: new Map(), revealed: new Set() };
  const conceptFilter = { lesson: 0, text: "" };
  let activePdfUrl;
  let mock = null;

  function readMarks() {
    try {
      const entries = JSON.parse(localStorage.getItem(markerKey) || "[]");
      return new Set(Array.isArray(entries) ? entries.filter(id => questionById.has(id)) : []);
    } catch { return new Set(); }
  }

  const marks = readMarks();

  function announce(message) {
    status.textContent = message;
  }

  function escape(value) {
    return String(value).replace(/[&<>"']/g, character => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
    })[character]);
  }

  function pad(number) {
    return String(number).padStart(2, "0");
  }

  function readRoute() {
    const [path, query] = location.hash.slice(1).split("?");
    const [view, id] = path.split("/");
    return {
      view: ["lectures", "concepts", "quiz"].includes(view) ? view : "lectures",
      id: Number(id) || 0,
      pdfPage: Number(new URLSearchParams(query).get("page")) || 0
    };
  }

  function sourceLinks(lesson, pages, label = "PDF 근거") {
    return `<div class="sources"><span class="muted">${label}</span>
      ${[...new Set(pages)].map(page => `<a href="#lectures/${lesson}?page=${page}"
        aria-label="${lesson}강 PDF ${page}쪽 근거">${lesson}강 · ${page}쪽</a>`).join("")}</div>`;
  }

  function hero(kicker, title, description, action = "") {
    return `<section class="hero"><div><p class="eyebrow">${kicker}</p><h1>${title}</h1>
      <p>${description}</p></div>${action}</section>`;
  }

  function updateBadge() {
    const badge = document.querySelector("#saved-count");
    badge.hidden = marks.size === 0;
    badge.textContent = marks.size;
    badge.setAttribute("aria-label", `체크한 문제 ${marks.size}개`);
    const total = document.querySelector("[data-mark-count]");
    if (total) total.textContent = marks.size;
  }

  function renderLectures() {
    return `${hero("2026학년도 2학기", "AI 리터러시 시험 노트",
      '1–15강을 읽고, 중요한 개념을 익히고, 문제로 확인하세요.',
      '<a class="button" href="#quiz">문제 풀기</a>')}
      <section aria-labelledby="lecture-list-title">
        <div class="heading-line"><h2 id="lecture-list-title">강의록</h2>
          <a class="meta" href="${examScope}" target="_blank" rel="noopener">공식 시험범위</a></div>
        <details class="panel pdf-library">
          <summary>기기에 있는 원본 PDF 연결</summary>
          <p class="meta">강의 번호가 들어 있는 PDF 파일을 여러 개 선택하면 각 강의에 연결돼요.</p>
          <label class="field">강의록 PDF<input class="file-picker" id="pdf-library-picker" type="file" multiple accept="application/pdf,.pdf"></label>
          <p class="meta" id="pdf-library-status" role="status"></p>
        </details>
        <div class="lesson-list">
          ${lessons.map(lesson => `<a class="lesson-row" href="#lectures/${lesson.id}">
            <span class="lesson-no">${pad(lesson.id)}강</span>
            <span class="lesson-title">${escape(lesson.title)}</span>
            <span class="lesson-meta meta">핵심 ${lesson.concepts.length}개 · 문제 ${lesson.questions.length}개</span></a>`).join("")}
        </div>
      </section>`;
  }

  function renderLecture(lesson, page) {
    const maxPage = pagesByLesson[lesson.id - 1];
    const isSource = Number.isInteger(page) && page >= 1 && page <= maxPage;
    return `<a href="#lectures" class="button neutral">강의 목록</a>
      <header class="detail-header"><span class="tag">${lesson.id}강</span>
        <h1>${escape(lesson.title)}</h1><p>${escape(lesson.overview)}</p></header>
      <div class="stack">
        <section class="panel pdf-panel ${isSource ? "focused-source" : ""}" id="source-panel" aria-labelledby="pdf-heading">
          <h2 id="pdf-heading">${isSource ? `근거 확인 · PDF ${page}쪽` : "원본 강의록"}</h2>
          <p class="meta">페이지 번호는 PDF 뷰어에서 첫 장을 1쪽으로 센 기준이에요.</p>
          <div class="pdf-actions" id="pdf-actions"><p class="meta">원본 PDF 확인 중…</p></div>
          <p class="pdf-status meta" id="pdf-status" role="status"></p>
        </section>
        <div class="buttons">
          <a class="button" href="#concepts/${lesson.id}">이 강의 중요개념</a>
          <a class="button primary" data-open-practice href="#quiz/${lesson.id}">이 강의 문제 풀기</a>
        </div>
        ${lesson.sections.map((section, i) => `<section class="panel ${isSource && section.pages.includes(page) ? "focused-source" : ""}">
          <h2>${escape(section.title)}</h2>
          <ul>${section.items.map(item => `<li>${escape(item)}</li>`).join("")}</ul>
          ${sourceLinks(lesson.id, section.pages)}</section>`).join("")}
      </div>`;
  }

  function pdfDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open("ai-literacy-local-pdfs", 1);
      request.onupgradeneeded = () => request.result.createObjectStore("pdfs");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function accessPdf(id, file) {
    const db = await pdfDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction("pdfs", file ? "readwrite" : "readonly");
        const list = tx.objectStore("pdfs");
        const request = file ? list.put(file, id) : list.get(id);
        tx.oncomplete = () => resolve(request.result);
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }

  async function availablePdf(id) {
    if (memoryPdfs.has(id)) return memoryPdfs.get(id);
    const href = `./pdfs/${pad(id)}.pdf`;
    if (location.protocol !== "file:" && !bundledPdfs.has(id)) {
      const exists = await fetch(href, { method: "HEAD" })
        .then(response => response.ok && /pdf/i.test(response.headers.get("content-type") || ""))
        .catch(() => false);
      bundledPdfs.set(id, exists);
    }
    if (bundledPdfs.get(id)) return href;
    const saved = await accessPdf(id).catch(() => null);
    if (saved) memoryPdfs.set(id, saved);
    return saved || (location.protocol === "file:" ? href : null);
  }

  async function storePdf(id, file) {
    const header = await file.slice(0, 5).text().catch(() => "");
    if (header !== "%PDF-") return null;
    memoryPdfs.set(id, file);
    return await accessPdf(id, file).then(() => true, () => false);
  }

  function pdfPicker() {
    return '<label class="field">이 강의 PDF 선택<input class="file-picker" id="pdf-picker" type="file" accept="application/pdf,.pdf"></label>';
  }

  function bindPdfPicker(mount, lesson, page) {
    mount.querySelector("#pdf-picker").addEventListener("change", async event => {
      const file = event.target.files[0];
      if (!file) return;
      const saved = await storePdf(lesson.id, file);
      const message = document.querySelector("#pdf-status");
      if (!mount.isConnected) return;
      if (saved === null) {
        message.textContent = "PDF 파일을 선택해 주세요.";
        return;
      }
      await fillPdf(lesson, page);
      message.textContent = saved ? "이 브라우저에 PDF를 연결했어요." : "이번 방문 동안 PDF를 볼 수 있어요.";
    });
  }

  async function fillPdf(lesson, page) {
    const mount = document.querySelector("#pdf-actions");
    if (!mount) return;
    const pdf = await availablePdf(lesson.id);
    if (!mount.isConnected) return;
    if (!pdf) {
      mount.innerHTML = `${pdfPicker()}
        <p class="meta">선택한 PDF는 이 브라우저에 저장됩니다.</p>`;
      bindPdfPicker(mount, lesson, page);
      return;
    }
    const path = pdf instanceof Blob ? URL.createObjectURL(pdf) : pdf;
    if (pdf instanceof Blob) {
      if (activePdfUrl) URL.revokeObjectURL(activePdfUrl);
      activePdfUrl = path;
    }
    const maxPage = pagesByLesson[lesson.id - 1];
    const initial = Number.isInteger(page) && page > 0 && page <= maxPage ? page : 1;
    mount.innerHTML = `<div class="pdf-jump"><label for="pdf-page">PDF 쪽</label>
      <input id="pdf-page" type="number" inputmode="numeric" min="1" max="${maxPage}" step="1" value="${initial}">
      <a class="button primary" id="pdf-open" href="${escape(path)}#page=${initial}" target="_blank" rel="noopener">PDF 열기</a>
      <span class="meta">총 ${maxPage}쪽</span></div>${location.protocol === "file:" && !(pdf instanceof Blob)
        ? `<details><summary>PDF가 열리지 않나요?</summary>${pdfPicker()}</details>` : ""}`;
    mount.querySelector("#pdf-page").addEventListener("input", event => {
      const field = event.target;
      mount.querySelector("a").href = `${path}#page=${field.validity.valid && field.value ? field.value : 1}`;
    });
    if (mount.querySelector("#pdf-picker")) bindPdfPicker(mount, lesson, page);
  }

  function lessonOptions(selected) {
    return `<option value="0">전체 강의</option>${lessons.map(lesson =>
      `<option value="${lesson.id}" ${lesson.id === selected ? "selected" : ""}>${lesson.id}강 · ${escape(lesson.title)}</option>`).join("")}`;
  }

  function renderConcepts() {
    return `${hero("빠른 복습", "중요개념", "용어와 뜻을 비교하고 근거 페이지를 확인하세요.")}
      <div class="filters"><div class="fields">
        <label class="field">강의 선택<select id="concept-lesson">${lessonOptions(conceptFilter.lesson)}</select></label>
        <label class="field">개념 검색<input type="search" id="concept-search" placeholder="용어 또는 설명 검색" value="${escape(conceptFilter.text)}"></label>
      </div></div>
      <div class="heading-line"><h2>개념 목록</h2><p id="concept-count" class="meta" role="status"></p></div>
      <div class="stack concept-grid" id="concept-results"></div>`;
  }

  function updateConcepts() {
    const query = conceptFilter.text.trim().toLocaleLowerCase().normalize("NFC").replace(/\s+/g, "");
    const results = lessons.filter(l => !conceptFilter.lesson || l.id === conceptFilter.lesson)
      .flatMap(l => l.concepts.map(c => ({ ...c, lesson: l.id })))
      .filter(c => `${c.term}${c.meaning}`.toLocaleLowerCase().normalize("NFC").replace(/\s+/g, "").includes(query));
    document.querySelector("#concept-count").textContent = `${results.length}개`;
    document.querySelector("#concept-results").innerHTML = results.length ? results.map(c => `<article class="panel">
      <h3>${escape(c.term)}</h3><p class="panel-text">${escape(c.meaning)}</p>
      ${sourceLinks(c.lesson, c.pages)}</article>`).join("") : '<p class="empty">검색 조건에 맞는 개념이 없어요.</p>';
  }

  function checkedControl(question) {
    return `<label class="mark-check"><input type="checkbox" data-mark="${question.id}"
      aria-label="${question.lesson}강 ${question.number}번 복습 체크" ${marks.has(question.id) ? "checked" : ""}>복습 체크</label>`;
  }

  function renderQuestion(question, index, attempt) {
    const choice = attempt.choices.get(question.id);
    const isMock = attempt === mock;
    const revealed = isMock ? attempt.submitted : attempt.revealed.has(question.id);
    const correct = choice === question.answer;
    const titleId = `question-title-${question.id}`;
    const answerText = question.options[question.answer];
    const feedback = revealed ? `<div class="feedback" tabindex="-1">
      <p><strong class="${correct ? "feedback-right" : "feedback-wrong"}">${correct ? "정답" : choice === undefined ? "미응답" : "오답"}</strong>
      · 정답 ${escape(answerText)}</p><p>${escape(question.explanation)}</p>
      ${sourceLinks(question.lesson, question.pages)}</div>` : "";
    return `<article class="question" data-question="${question.id}" aria-labelledby="${titleId}">
      <div class="question-top"><div class="question-ref"><span class="tag">${question.lesson}강</span>
        <span class="meta">${isMock ? `문제 ${index + 1}` : `${question.number}번`}</span></div>
        ${checkedControl(question)}</div>
      <h2 id="${titleId}">${escape(question.prompt)}</h2>
      <fieldset class="options" aria-labelledby="${titleId}" ${revealed ? "disabled" : ""}>
        ${question.options.map((option, i) => {
          const color = !revealed ? "" : i === question.answer ? "correct" : i === choice ? "wrong" : "";
          return `<label class="option ${color}"><input type="radio" name="q-${question.id}" value="${i}"
            data-choice="${question.id}" ${choice === i ? "checked" : ""}>
            <span class="option-text">${question.options.length === 4 ? `${"①②③④"[i]} ` : ""}${escape(option)}</span></label>`;
        }).join("")}
      </fieldset>
      ${isMock ? "" : `<div class="question-actions buttons">${revealed
        ? `<button class="button neutral" data-retry="${question.id}">다시 풀기</button>`
        : `<button class="button" data-reveal="${question.id}">${choice === undefined ? "정답·풀이 보기" : "채점·풀이 보기"}</button>`}</div>`}
      ${feedback}</article>`;
  }

  function practiceQuestions() {
    return allQuestions.filter(q => (!practice.lesson || practice.lesson === q.lesson)
      && (!practice.onlyChecked || marks.has(q.id)));
  }

  function renderQuiz() {
    return `${hero("기말 대비", "문제풀기", "강의록을 바탕으로 만든 연습문제예요. 체크하고 다시 풀 수 있어요.",
      `<button class="button" id="start-mock" ${allQuestions.length >= 25 ? "" : "disabled"}>${mock && !mock.submitted ? "모의시험 이어 풀기" : "25문제 모의시험"}</button>`)}
      <div class="filters"><div class="fields">
        <label class="field">강의 선택<select id="quiz-lesson">${lessonOptions(practice.lesson)}</select></label>
        <label class="check-only"><input type="checkbox" id="only-marked" ${practice.onlyChecked ? "checked" : ""}>
          체크한 문제만 <span class="tag" data-mark-count>${marks.size}</span></label>
      </div></div>
      <div class="heading-line" id="quiz-results-heading" tabindex="-1"><h2>연습문제</h2>
        <p id="question-count" class="meta" role="status"></p></div>
      <div id="quiz-results"></div>`;
  }

  function updatePractice() {
    const questions = practiceQuestions();
    const last = Math.max(0, Math.ceil(questions.length / pageSize) - 1);
    practice.page = Math.min(practice.page, last);
    const offset = practice.page * pageSize;
    document.querySelector("#question-count").textContent = questions.length
      ? `${offset + 1}–${Math.min(offset + pageSize, questions.length)} / ${questions.length}문제` : "0문제";
    document.querySelector("#quiz-results").innerHTML = !questions.length
      ? `<div class="empty"><p>${practice.onlyChecked ? "이 범위에 체크한 문제가 아직 없어요." : "이 범위에 문제가 없어요."}</p>
          ${practice.onlyChecked ? '<button class="button" id="show-all-questions">전체 문제 보기</button>' : ""}</div>`
      : `<div class="stack">${questions.slice(offset, offset + pageSize).map((q, i) => renderQuestion(q, offset + i, practice)).join("")}</div>
        ${last > 0 ? `<div class="pagination"><button class="button neutral" data-step="-1" ${practice.page === 0 ? "disabled" : ""}>이전</button>
          <span class="meta">${practice.page + 1} / ${last + 1} 페이지</span>
          <button class="button neutral" data-step="1" ${practice.page === last ? "disabled" : ""}>다음</button></div>` : ""}`;
  }

  function shuffled(values) {
    const copy = [...values];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function startMock() {
    const groups = shuffled(lessons.map(l => shuffled(allQuestions.filter(q => q.lesson === l.id))));
    const questions = [];
    while (questions.length < 25 && groups.some(group => group.length)) {
      for (const group of groups) {
        if (group.length) questions.push(group.pop());
        if (questions.length === 25) break;
      }
    }
    mock = { questions: shuffled(questions), choices: new Map(), submitted: false };
  }

  function renderMock() {
    const total = mock.questions.length;
    const correct = mock.questions.filter(q => mock.choices.get(q.id) === q.answer).length;
    return `<div class="buttons"><a class="button neutral" href="#quiz">연습문제</a></div>
      <header class="detail-header"><span class="tag">모의시험</span><h1>25문제 모의시험</h1>
        <p class="muted">1–15강 · 문항당 2점 · 50점 만점</p></header>
      <section class="panel mock-summary" id="mock-summary" tabindex="-1">
        ${mock.submitted ? `<h2>${correct * 2}점 / ${total * 2}점</h2><p>${total}문제 중 ${correct}문제를 맞혔어요. 아래에서 정답과 풀이를 확인하세요.</p>
          <div class="buttons"><button class="button primary" id="new-mock">새 모의시험</button></div>`
          : `<h2 id="mock-progress">${mock.choices.size} / ${total}문제 응답</h2>
          <progress class="mock-meter" id="mock-meter" max="${total}" value="${mock.choices.size}" aria-label="응답한 문항 수"></progress>`}
      </section>
      <div class="stack">${mock.questions.map((q, i) => renderQuestion(q, i, mock)).join("")}</div>
      ${mock.submitted ? "" : '<div class="question-actions"><button class="button primary" id="submit-mock">제출하고 채점하기</button></div>'}`;
  }

  function render({ scroll = true } = {}) {
    const route = readRoute();
    for (const link of navLinks) {
      if (link.dataset.nav === route.view) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const lesson = lessons.find(l => l.id === route.id);
    if (!lessons.length) {
      main.innerHTML = '<p class="empty">강의 데이터를 불러오지 못했어요. 프로젝트 파일이 모두 있는지 확인해 주세요.</p>';
    } else if (route.view === "lectures") {
      main.innerHTML = lesson ? renderLecture(lesson, route.pdfPage) : renderLectures();
      if (lesson) fillPdf(lesson, route.pdfPage);
    } else if (route.view === "concepts") {
      conceptFilter.lesson = lesson?.id || 0;
      main.innerHTML = renderConcepts();
      updateConcepts();
    } else if (location.hash === "#quiz/mock" && allQuestions.length >= 25) {
      if (!mock) startMock();
      main.innerHTML = renderMock();
    } else {
      practice.lesson = lesson?.id || 0;
      main.innerHTML = renderQuiz();
      updatePractice();
    }
    updateBadge();
    if (scroll) {
      if (lesson && route.view === "lectures" && route.pdfPage) {
        document.querySelector("#source-panel")?.scrollIntoView({ block: "start" });
      } else window.scrollTo(0, 0);
    }
  }

  function replacePracticeCard(button, id, focusFeedback) {
    const question = questionById.get(id);
    const card = button.closest(".question");
    card.outerHTML = renderQuestion(question, 0, practice);
    const replacement = document.querySelector(`[data-question="${id}"]`);
    replacement.querySelector(focusFeedback ? ".feedback" : "input[type=radio]")?.focus({ preventScroll: true });
  }

  main.addEventListener("input", event => {
    if (event.target.id === "concept-search") {
      conceptFilter.text = event.target.value;
      updateConcepts();
    }
  });

  main.addEventListener("change", event => {
    const field = event.target;
    if (field.id === "pdf-library-picker") {
      const selected = [...field.files];
      const message = document.querySelector("#pdf-library-status");
      field.disabled = true;
      message.textContent = "강의록을 연결하는 중이에요.";
      (async () => {
        let sessionOnly = 0;
        let skipped = 0;
        const added = new Set();
        for (const file of selected) {
          const match = file.name.normalize("NFKC").match(/(?:^|\s)(0?[1-9]|1[0-5])(?=\s|강|\.pdf$)/i);
          const id = Number(match?.[1]);
          if (!lessons.some(lesson => lesson.id === id) || added.has(id)) {
            skipped++;
            continue;
          }
          const saved = await storePdf(id, file);
          if (saved === null) skipped++;
          else {
            added.add(id);
            if (!saved) sessionOnly++;
          }
        }
        const temporary = sessionOnly ? ` ${sessionOnly}개는 이번 방문 중에만 보여요.` : "";
        const omitted = skipped ? ` ${skipped}개는 파일 이름이나 형식을 확인해 주세요.` : "";
        message.textContent = `${added.size}개 강의에 PDF를 연결했어요.${temporary}${omitted}`;
        field.disabled = false;
        field.value = "";
      })();
    } else if (field.id === "concept-lesson" || field.id === "quiz-lesson") {
      const base = field.id === "concept-lesson" ? "concepts" : "quiz";
      practice.page = 0;
      location.hash = base + (field.value !== "0" ? `/${field.value}` : "");
    } else if (field.id === "only-marked") {
      practice.onlyChecked = field.checked;
      practice.page = 0;
      updatePractice();
    } else if (field.dataset.mark) {
      if (field.checked) marks.add(field.dataset.mark);
      else marks.delete(field.dataset.mark);
      let saved = true;
      try { localStorage.setItem(markerKey, JSON.stringify([...marks])); }
      catch { saved = false; }
      announce(saved ? (field.checked ? "복습 체크를 저장했어요." : "복습 체크를 해제했어요.") : "이 방문 중에는 복습 체크를 유지해요.");
      updateBadge();
      if (!field.checked && practice.onlyChecked && location.hash !== "#quiz/mock") {
        const next = field.closest(".question").nextElementSibling?.dataset.question;
        updatePractice();
        (next ? document.querySelector(`[data-mark="${next}"]`) : document.querySelector("#only-marked"))?.focus({ preventScroll: true });
      }
    } else if (field.dataset.choice) {
      const id = field.dataset.choice;
      if (location.hash === "#quiz/mock") {
        mock.choices.set(id, Number(field.value));
        document.querySelector("#mock-progress").textContent = `${mock.choices.size} / ${mock.questions.length}문제 응답`;
        document.querySelector("#mock-meter").value = mock.choices.size;
      } else {
        practice.choices.set(id, Number(field.value));
        field.closest(".question").querySelector("[data-reveal]").textContent = "채점·풀이 보기";
      }
    }
  });

  main.addEventListener("click", event => {
    if (event.target.closest("[data-open-practice]")) {
      practice.onlyChecked = false;
      practice.page = 0;
    }
    const button = event.target.closest("button");
    if (!button) return;
    if (button.id === "start-mock") {
      if (!mock || mock.submitted) startMock();
      location.hash = "quiz/mock";
    } else if (button.id === "new-mock") {
      startMock();
      render();
      document.querySelector("#mock-summary").focus({ preventScroll: true });
    } else if (button.id === "submit-mock") {
      mock.submitted = true;
      render();
      document.querySelector("#mock-summary").focus();
    } else if (button.id === "show-all-questions") {
      practice.onlyChecked = false;
      document.querySelector("#only-marked").checked = false;
      updatePractice();
      document.querySelector("#only-marked").focus();
    } else if (button.dataset.step) {
      practice.page += Number(button.dataset.step);
      updatePractice();
      document.querySelector("#quiz-results-heading").focus();
    } else if (button.dataset.reveal) {
      practice.revealed.add(button.dataset.reveal);
      replacePracticeCard(button, button.dataset.reveal, true);
    } else if (button.dataset.retry) {
      practice.revealed.delete(button.dataset.retry);
      practice.choices.delete(button.dataset.retry);
      replacePracticeCard(button, button.dataset.retry, false);
    }
  });

  document.querySelector(".skip").addEventListener("click", event => {
    event.preventDefault();
    main.focus();
  });
  document.querySelector(".bottom").addEventListener("click", event => {
    const link = event.target.closest("[data-nav]");
    if (link?.hash === location.hash) { event.preventDefault(); window.scrollTo(0, 0); }
  });
  window.addEventListener("hashchange", () => render());
  render({ scroll: Boolean(location.hash) });
})();
