(() => {
  const videos = [...document.querySelectorAll("video[data-studio-video]")];
  if (!videos.length) return;

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const play = video => {
    if (reducedMotion || document.hidden) return;
    video.play().catch(() => video.classList.remove("is-ready"));
  };

  videos.forEach(video => {
    const markReady = () => video.classList.add("is-ready");
    video.addEventListener("loadeddata", markReady, { once: true });
    video.addEventListener("error", () => video.classList.remove("is-ready"));
    if (video.readyState >= 2) markReady();
  });

  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        const video = entry.target;
        if (entry.isIntersecting) play(video);
        else video.pause();
      });
    }, { threshold: 0.12 });
    videos.forEach(video => observer.observe(video));
  } else {
    videos.forEach(play);
  }

  document.addEventListener("visibilitychange", () => {
    videos.forEach(video => {
      if (document.hidden) video.pause();
      else if (video.getBoundingClientRect().bottom > 0 && video.getBoundingClientRect().top < window.innerHeight) play(video);
    });
  });
})();