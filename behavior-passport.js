(() => {
  const menuButton = document.getElementById("mobileMenu");
  const nav = document.getElementById("mainNav");
  if (menuButton && nav) {
    menuButton.addEventListener("click", () => {
      const open = menuButton.getAttribute("aria-expanded") !== "true";
      menuButton.setAttribute("aria-expanded", String(open));
      nav.classList.toggle("open", open);
    });
    nav.querySelectorAll("a").forEach(link => link.addEventListener("click", () => {
      menuButton.setAttribute("aria-expanded", "false");
      nav.classList.remove("open");
    }));
  }

  const observations = {
    overview: {
      title: "Payment response status",
      status: "REVIEW",
      copy: "The candidate release returns a different status label for a successful payment. The HTTP status remains unchanged in this illustrative scenario.",
      before: '{\n  "status": "complete",\n  "paymentId": "pay_123"\n}',
      after: '{\n  "status": "settled",\n  "paymentId": "pay_123"\n}',
      evidence: "Evidence note: same scenario, same input fixture, different response field value. Confirm whether consumers depend on the previous status label."
    },
    response: {
      title: "Response payload shape",
      status: "CHANGED",
      copy: "A field value changed while the response retained the same top-level structure. This can still affect consumers that compare or branch on the value.",
      before: '{\n  "status": "complete",\n  "paymentId": "pay_123",\n  "amount": 4200\n}',
      after: '{\n  "status": "settled",\n  "paymentId": "pay_123",\n  "amount": 4200\n}',
      evidence: "Evidence note: one observed field value differs. Compatibility depends on the documented contract and downstream consumers."
    },
    errors: {
      title: "Error handling",
      status: "PRESERVED",
      copy: "The invalid payment scenario produced the same error category and HTTP response in both illustrative versions.",
      before: '{\n  "error": "PAYMENT_DECLINED",\n  "retryable": false\n}',
      after: '{\n  "error": "PAYMENT_DECLINED",\n  "retryable": false\n}',
      evidence: "Evidence note: no observable difference was found for this sample error scenario. This does not establish equivalence for untested inputs."
    },
    sideeffects: {
      title: "Order persistence",
      status: "PRESERVED",
      copy: "Both sample runs recorded one order write for the successful checkout scenario. No additional write was observed in this example.",
      before: 'writes: [\n  "orders.insert"\n]\nevents: [\n  "checkout.completed"\n]',
      after: 'writes: [\n  "orders.insert"\n]\nevents: [\n  "checkout.completed"\n]',
      evidence: "Evidence note: the observed side-effect sequence matches for this controlled example. External side effects would need safe test doubles or isolated environments."
    }
  };
  const tabs = [...document.querySelectorAll(".sample-tab")];
  const title = document.getElementById("observationTitle");
  const status = document.getElementById("observationStatus");
  const copy = document.getElementById("observationCopy");
  const before = document.querySelector("#baselineCode code");
  const after = document.querySelector("#candidateCode code");
  const evidence = document.getElementById("evidenceText");
  let active = "overview";
  function showObservation(key) {
    const item = observations[key];
    if (!item) return;
    active = key;
    title.textContent = item.title;
    status.textContent = item.status;
    status.className = "review-pill " + (item.status === "PRESERVED" ? "preserved-pill" : item.status === "CHANGED" ? "changed-pill" : "");
    copy.textContent = item.copy;
    before.textContent = item.before;
    after.textContent = item.after;
    evidence.textContent = item.evidence;
    tabs.forEach(tab => {
      const selected = tab.dataset.tab === key;
      tab.classList.toggle("active", selected);
      tab.setAttribute("aria-selected", String(selected));
    });
  }
  tabs.forEach(tab => tab.addEventListener("click", () => showObservation(tab.dataset.tab)));
  const next = document.getElementById("nextObservation");
  const order = ["overview", "response", "errors", "sideeffects"];
  if (next) next.addEventListener("click", () => {
    const index = order.indexOf(active);
    showObservation(order[(index + 1) % order.length]);
  });

  document.body.classList.add("motion-ready");
  const revealItems = [...document.querySelectorAll(".reveal")];
  if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    const observer = new IntersectionObserver(entries => entries.forEach(entry => {
      if (entry.isIntersecting) {
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      }
    }), { threshold: 0.12, rootMargin: "0px 0px -25px 0px" });
    revealItems.forEach(item => observer.observe(item));
  } else revealItems.forEach(item => item.classList.add("is-visible"));
})();