// Leave empty for demo play. Set to the HKIR Apps Script /exec URL for official scores.
const API_URL = "https://script.google.com/macros/s/AKfycbzmn2lhUD8LLS5KTexA5TenJjuFHB6QNa91LiZZ0zVRojV2BY4HxBCDxwoT6dW6DKoI4Q/exec";
const QUIZ_ID = "hkir";
const ANSWER_FEEDBACK_MS = 900;

const byId = id => document.getElementById(id);
const badgeForm = byId("badgeForm");
const rulesPopup = byId("rulesPopup");
const loadingOverlay = byId("loadingOverlay");
const badgeInput = byId("badgeInput");

let badgeNumber = "";
let launchRequestId = "";
let attemptId = "";
let gameQuestions = [];
let questionIndex = 0;
let selectedAnswers = [];
let score = 0;
let currentStreak = 0;
let bestStreak = 0;
let elapsedMs = 0;
let questionStartedAt = null;
let gameTimer = null;
let starting = false;
let gameEnded = false;
let submission = null;

byId("demoNote").classList.toggle("hidden", Boolean(API_URL));
byId("attemptRule").classList.toggle("hidden", !API_URL);
badgeForm.addEventListener("submit", showRules);
badgeInput.addEventListener("input", () => setBadgeMessage(""));
byId("startGame").addEventListener("click", startGame);
byId("retrySubmit").addEventListener("click", submitResult);
byId("playAgain").addEventListener("click", returnToLanding);
loadingOverlay.addEventListener("cancel", event => event.preventDefault());
byId("questionImage").addEventListener("error", event => event.currentTarget.classList.add("hidden"));

async function request(action, fields, method = "GET") {
  const url = new URL(API_URL);
  url.searchParams.set("quiz", QUIZ_ID);
  url.searchParams.set("action", action);
  const options = { method, cache: "no-store", signal: AbortSignal.timeout(20000) };

  if (method === "GET") {
    for (const [key, value] of Object.entries(fields)) url.searchParams.set(key, value);
  } else {
    // A string body uses text/plain, so Apps Script can receive it without a CORS preflight.
    options.body = JSON.stringify(fields);
  }

  const response = await fetch(url, options);
  if (!response.ok) throw new Error("HTTP " + response.status);

  const result = await response.json();
  if (result.quiz !== QUIZ_ID) throw new Error("HKIR API mismatch");
  return result;
}

function setBadgeMessage(message) {
  byId("badgeMessage").textContent = message;
  byId("badgeMessage").classList.toggle("hidden", !message);
}

async function showRules(event) {
  event.preventDefault();
  if (loadingOverlay.open || rulesPopup.open) return;

  const input = badgeInput.value.trim();
  if (!/^[0-9A-Za-z_-]{1,32}$/.test(input)) {
    setBadgeMessage("請輸入有效嘅 Badge Number（英文字母、數字、- 或 _）。");
    badgeInput.focus();
    return;
  }

  if (badgeNumber !== input) launchRequestId = "";
  badgeNumber = input;
  setBadgeMessage("");

  if (API_URL) {
    showLoading("正在驗證 Badge", "請稍候，系統正確認挑戰資格。");
    try {
      const result = await request("checkBadge", { badge: badgeNumber, requestId: launchRequestId });
      if (!result.success || !result.canPlay) {
        setBadgeMessage(result.message || "暫時未能開始挑戰。");
        return;
      }
    } catch (error) {
      console.error(error);
      setBadgeMessage("未能連接賽事伺服器，請稍後再試。");
      return;
    } finally {
      hideLoading();
    }
  }

  rulesPopup.showModal();
}

async function startGame() {
  if (starting || !rulesPopup.open) return;
  starting = true;
  rulesPopup.close();
  showLoading("正在準備題目", "請稍候。");

  try {
    let questions = DEMO_QUESTIONS;
    attemptId = "";
    if (API_URL) {
      if (!launchRequestId) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        launchRequestId = "hkir_" + Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
      }

      const result = await request("startAttempt", { badge: badgeNumber, requestId: launchRequestId }, "POST");
      if (!result.success) {
        if (result.reuseRequest === false) launchRequestId = "";
        setBadgeMessage(result.message || "暫時未能開始挑戰。");
        return;
      }
      attemptId = result.attemptId;
      questions = result.questions;
    }

    if (!Array.isArray(questions) || !questions.length) {
      setBadgeMessage("題庫未能載入，請稍後再試。");
      return;
    }

    gameQuestions = shuffleArray(questions);
    launchRequestId = "";
    resetGameState();
    await startCountdown();

    hideLoading();
    byId("landing").classList.add("hidden");
    byId("game").classList.remove("hidden");
    loadNextQuestion();
    gameTimer = setInterval(updateTimer, 100);
  } catch (error) {
    console.error(error);
    setBadgeMessage("未能載入挑戰，請再試一次。");
  } finally {
    hideLoading();
    starting = false;
  }
}

function resetGameState() {
  score = 0;
  questionIndex = 0;
  selectedAnswers = Array(gameQuestions.length).fill(null);
  currentStreak = 0;
  bestStreak = 0;
  elapsedMs = 0;
  questionStartedAt = null;
  gameEnded = false;
  submission = null;

  byId("score").textContent = "0";
  byId("questionTotal").textContent = gameQuestions.length;
  byId("questionProgress").max = gameQuestions.length;
  byId("gameTime").textContent = "0.0 秒";
}

function shuffleArray(array) {
  const shuffled = [...array];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled;
}

function loadNextQuestion() {
  const currentQuestion = gameQuestions[questionIndex];
  byId("questionNo").textContent = questionIndex + 1;
  byId("questionProgress").value = questionIndex + 1;
  byId("questionText").textContent = currentQuestion.question;

  const questionImage = byId("questionImage");
  const image = currentQuestion.image.trim();
  questionImage.classList.toggle("hidden", !image);
  if (image) {
    questionImage.src = image;
  } else {
    questionImage.removeAttribute("src");
  }

  const optionsDiv = byId("options");
  optionsDiv.replaceChildren();
  currentQuestion.options.forEach((option, index) => {
    const button = document.createElement("button");
    button.type = "button";
    const letter = document.createElement("span");
    letter.className = "option-letter";
    letter.textContent = String.fromCharCode(65 + index);
    button.append(letter, document.createTextNode(option));
    button.addEventListener("click", () => handleAnswer(index));
    optionsDiv.appendChild(button);
  });

  byId("questionText").focus({ preventScroll: true });
  questionStartedAt = performance.now();
  updateTimer();
}

function updateTimer() {
  const currentMs = questionStartedAt === null ? 0 : performance.now() - questionStartedAt;
  byId("gameTime").textContent = formatTime(elapsedMs + currentMs, 1);
}

function formatTime(milliseconds, decimals) {
  return (milliseconds / 1000).toFixed(decimals) + " 秒";
}

function handleAnswer(selectedIndex) {
  if (gameEnded || questionStartedAt === null) return;

  elapsedMs += performance.now() - questionStartedAt;
  questionStartedAt = null;
  updateTimer();
  byId("options").querySelectorAll("button").forEach(button => { button.disabled = true; });

  const currentQuestion = gameQuestions[questionIndex];
  const correctIndex = currentQuestion.answer.charCodeAt(0) - 65;
  // Keep the original question index so the server can grade the shuffled round.
  selectedAnswers[currentQuestion.id] = selectedIndex;

  const correct = selectedIndex === correctIndex;
  if (correct) {
    score++;
    currentStreak++;
    bestStreak = Math.max(bestStreak, currentStreak);
  } else {
    currentStreak = 0;
  }

  byId("score").textContent = score;
  showResult(correct, currentQuestion.options[correctIndex]);

  setTimeout(() => {
    byId("resultPopup").classList.add("hidden");
    questionIndex++;
    if (questionIndex === gameQuestions.length) {
      endGame();
    } else {
      loadNextQuestion();
    }
  }, ANSWER_FEEDBACK_MS);
}

function showResult(correct, answerText) {
  const popupTitle = byId("popupTitle");
  popupTitle.textContent = correct ? "答啱！" : "答錯";
  popupTitle.className = "result-title " + (correct ? "correct" : "wrong");
  byId("correctAnswerText").textContent = answerText;
  byId("resultPopup").classList.remove("hidden");
}

function endGame() {
  if (gameEnded) return;
  gameEnded = true;
  clearInterval(gameTimer);

  const resultMs = Math.max(1, Math.round(elapsedMs));
  byId("game").classList.add("hidden");
  byId("end").classList.remove("hidden");
  byId("finalBadge").textContent = badgeNumber;
  byId("finalScore").textContent = score + " / " + gameQuestions.length;
  byId("finalTime").textContent = formatTime(resultMs, 3);
  byId("bestStreak").textContent = bestStreak + " 題";
  byId("endTitle").focus();

  if (API_URL) {
    submission = { badge: badgeNumber, requestId: attemptId, answers: selectedAnswers, elapsedMs: resultMs };
    submitResult();
  } else {
    byId("submitStatus").textContent = "此局為試玩成績。";
  }
}

async function submitResult() {
  const status = byId("submitStatus");
  const retry = byId("retrySubmit");
  const playAgain = byId("playAgain");

  retry.classList.add("hidden");
  status.classList.remove("error");
  status.textContent = "正在提交成績…";
  playAgain.disabled = true;

  try {
    const result = await request("submitResult", submission, "POST");
    if (!result.success) throw new Error(result.message || "提交失敗");
    status.textContent = "成績已記錄。";
    byId("finalScore").textContent = result.score + " / " + gameQuestions.length;
    byId("finalTime").textContent = formatTime(result.elapsedMs, 3);
  } catch (error) {
    console.error(error);
    status.classList.add("error");
    status.textContent = "暫時未能確認提交，請按「重新提交」。";
    retry.classList.remove("hidden");
  } finally {
    playAgain.disabled = false;
  }
}

function returnToLanding() {
  byId("end").classList.add("hidden");
  byId("landing").classList.remove("hidden");
  byId("retrySubmit").classList.add("hidden");
  byId("submitStatus").classList.remove("error");
  byId("submitStatus").textContent = "";
  badgeInput.focus();
  badgeInput.select();
}

function showLoading(title, message) {
  byId("loadingTitle").textContent = title;
  byId("loadingText").textContent = message;
  if (!loadingOverlay.open) loadingOverlay.showModal();
}

function hideLoading() {
  if (loadingOverlay.open) loadingOverlay.close();
}

async function startCountdown() {
  for (const number of [3, 2, 1]) {
    showLoading(String(number), "準備起步");
    await new Promise(resolve => setTimeout(resolve, 700));
  }
}
