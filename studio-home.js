(() => {
  const video = document.getElementById("hero-video");
  if (!video) return;
  const markReady = () => video.classList.add("is-ready");
  video.addEventListener("loadeddata", markReady, { once: true });
  video.addEventListener("error", () => video.classList.remove("is-ready"));
  const attemptPlay = () => video.play().catch(() => video.classList.remove("is-ready"));
  if (video.readyState >= 2) markReady();
  attemptPlay();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) video.pause();
    else attemptPlay();
  });
})();