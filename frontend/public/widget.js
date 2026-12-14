(function () {
  'use strict';

  // 1. Вспомогательная функция телеметрии для диагностики в реальном времени
  function sendTelemetry(step, detail) {
    try {
      var d = detail ? '&d=' + encodeURIComponent(String(detail).slice(0, 200)) : '';
      var url = 'https://api.getvoxly.ru/api/v1/public/chat/debug?step=' + encodeURIComponent(step) + d + '&t=' + Date.now();
      if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
        navigator.sendBeacon(url);
      } else {
        var img = new Image();
        if (typeof window !== 'undefined') {
          window._gvx_imgs = window._gvx_imgs || [];
          window._gvx_imgs.push(img);
        }
        img.src = url;
      }
    } catch (e) {}
  }

  // Сигнал о старте выполнения скрипта в браузере
  sendTelemetry('script_loaded', typeof document !== 'undefined' ? document.readyState : 'no_doc');

  // 2. Безопасная работа с хранилищем (защита от крашей в Incognito / Private Browsing / Cookie Blockers)
  var memStorage = {};
  var safeStorage = {
    getItem: function (key) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          return window.localStorage.getItem(key);
        }
      } catch (e) {}
      return memStorage[key] || null;
    },
    setItem: function (key, value) {
      try {
        if (typeof window !== 'undefined' && window.localStorage) {
          window.localStorage.setItem(key, value);
          return;
        }
      } catch (e) {}
      memStorage[key] = String(value);
    },
  };

  var memSessionStorage = {};
  var safeSessionStorage = {
    getItem: function (key) {
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          return window.sessionStorage.getItem(key);
        }
      } catch (e) {}
      return memSessionStorage[key] || null;
    },
    setItem: function (key, value) {
      try {
        if (typeof window !== 'undefined' && window.sessionStorage) {
          window.sessionStorage.setItem(key, value);
          return;
        }
      } catch (e) {}
      memSessionStorage[key] = String(value);
    },
  };

  // Вспомогательная функция для cookies с защитой от SecurityError
  function getCookie(name) {
    try {
      if (typeof document === 'undefined' || !document.cookie) return null;
      var match = document.cookie.match(new RegExp('(?:^|; )' + name.replace(/([.$?*|{}()[\]\\/+^])/g, '\\$1') + '=([^;]*)'));
      return match ? decodeURIComponent(match[1]) : null;
    } catch (e) {
      return null;
    }
  }

  // 3. Отказоустойчивый поиск ID канала (только стандартные селекторы CSS2)
  function getChannelAccountId() {
    try {
      var s1 = document.querySelector('script[data-account-id]');
      if (s1) {
        var id1 = s1.getAttribute('data-account-id');
        if (id1 && id1.trim()) return id1.trim();
      }
    } catch (e) {}

    try {
      var s2 = document.querySelector('script[data-channel-id]');
      if (s2) {
        var id2 = s2.getAttribute('data-channel-id');
        if (id2 && id2.trim()) return id2.trim();
      }
    } catch (e) {}

    try {
      if (document.currentScript) {
        var idCur =
          document.currentScript.getAttribute('data-account-id') ||
          document.currentScript.getAttribute('data-channel-id');
        if (idCur && idCur.trim()) return idCur.trim();
      }
    } catch (e) {}

    try {
      var allScripts = document.getElementsByTagName('script');
      for (var i = 0; i < allScripts.length; i++) {
        var tag = allScripts[i];
        var idAttr = tag.getAttribute('data-account-id') || tag.getAttribute('data-channel-id');
        if (idAttr && idAttr.trim()) return idAttr.trim();
      }
    } catch (e) {}

    return '';
  }

  function getScriptElement() {
    try {
      return (
        document.querySelector('script[data-account-id]') ||
        document.querySelector('script[data-channel-id]') ||
        document.currentScript ||
        null
      );
    } catch (e) {
      return document.currentScript || null;
    }
  }

  // 3.01 Интернационализация и многоязычность (i18n: ru / en)
  var I18N = {
    ru: {
      defaultTitle: 'Онлайн-консультант',
      defaultGreeting: 'Здравствуйте! Чем я могу вам помочь? Напишите ваш вопрос, и я сразу отвечу.',
      defaultPlaceholder: 'Введите ваш вопрос...',
      defaultStatus: 'Онлайн',
      defaultSubOnline: 'В сети · Консультант онлайн',
      defaultAiSubOnline: 'AI-ассистент онлайн',
      defaultConsultantName: 'Консультант',
      badgeDefault: 'Задайте вопрос',
      typingText: 'печатает...',
      sendBtnTitle: 'Отправить',
      expandBtnTitle: 'Развернуть окно',
      collapseBtnTitle: 'Свернуть окно',
      closeBtnTitle: 'Закрыть окно',
      attachBtnTitle: 'Прикрепить фото или документ',
      attachPhoneLabel: 'Укажите телефон для прикрепления файла:',
      attachPhonePlaceholder: '+7 (999) 000-00-00',
      attachSubmitBtn: 'Выбрать файл',
      attachCancelTitle: 'Отмена',
      attachPhoneError: 'Пожалуйста, укажите действующий номер телефона.',
      networkConnecting: 'Проблема со связью. Повторное подключение...',
      networkRetryBtn: 'Повторить',
      networkRetryCountdown: 'Проблема со связью. Повтор через {sec} сек...',
      networkFailed: 'Не удалось связаться с сервером.',
      networkSending: 'Отправка...',
      consentText: 'Нажимая «Отправить», вы даете согласие на обработку персональных данных.',
      fileUploadSizeLimit: 'Размер файла не должен превышать 20 МБ',
      fileUploadLoading: 'Загрузка {name}...',
      fileUploadError: 'Ошибка загрузки: {error}',
      fileUploadFailedNetwork: 'Не удалось загрузить файл. Проверьте соединение с интернетом.',
      emptyServerResponse: 'Пустой ответ сервера',
      removeFileTitle: 'Удалить файл',
      fileFallback: 'Файл',
      previewAlt: 'Превью',
      consultantAvatarAlt: 'Консультант',
      photoAlt: 'Фотография',
      documentFallback: 'Документ',
      operatorNeededMsg: 'Спасибо за обращение! Мы зафиксировали заявку в CRM. Специалист свяжется с вами в ближайшее время.',
      proactiveDefaultMsg: 'Я онлайн, спрашивайте, готов вам помочь',
      bannerContinueIn: 'Продолжить в {label}',
      bannerActionText: 'Перейти →',
      bannerContinueInMulti: 'Продолжить в:',
      waDefaultPreText: 'Здравствуйте! [ID:ref_{visitorId}]',
      prechatTgTitle: 'Написать в Telegram',
      prechatWaTitle: 'Написать в WhatsApp',
      prechatMaxTitle: 'Написать в MAX',
      prechatTgSub: 'обычно отвечает за 2 мин',
      prechatWaSub: 'в сети',
      prechatMaxSub: 'быстрый ответ в MAX',
      prechatTgCta: 'Отправить в Telegram',
      prechatWaCta: 'Отправить в WhatsApp',
      prechatMaxCta: 'Перейти в MAX',
      prechatNameLabel: 'Ваше имя *',
      prechatNamePlaceholder: 'Например, Иван',
      prechatPhoneLabel: 'Телефон (необязательно)',
      prechatPhonePlaceholder: '+7 (999) 000-00-00',
      prechatMsgLabel: 'Сообщение *',
      prechatMsgPlaceholder: 'Напишите ваш вопрос...',
      prechatMaxMsgPlaceholder: 'Напишите ваш вопрос (скопируем в буфер при переходе)...',
      prechatDefaultGreeting: 'Здравствуйте! Напишите имя и ваш вопрос — сразу передадим менеджеру.',
      prechatRequiredError: 'Укажите ваше имя и текст сообщения',
      prechatMaxClipboardHint: 'Текст вопроса скопируется в буфер — просто вставьте его в чат MAX',
      prechatFooterNote: 'После нажатия откроется приложение мессенджера с вашим обращением',
      prechatPreparing: 'Переход...',
      prechatDefaultVisitorName: 'Посетитель',
      prechatCloseTitle: 'Закрыть',
    },
    en: {
      defaultTitle: 'Chat with us',
      defaultGreeting: 'Hello! How can we help you today? Feel free to ask any question.',
      defaultPlaceholder: 'Type your message...',
      defaultStatus: 'Online',
      defaultSubOnline: 'Online · Assistant ready',
      defaultAiSubOnline: 'AI Assistant online',
      defaultConsultantName: 'Assistant',
      badgeDefault: 'Ask a question',
      typingText: 'typing...',
      sendBtnTitle: 'Send',
      expandBtnTitle: 'Expand window',
      collapseBtnTitle: 'Collapse window',
      closeBtnTitle: 'Close window',
      attachBtnTitle: 'Attach photo or document',
      attachPhoneLabel: 'Provide your phone to attach files:',
      attachPhonePlaceholder: '+1 (555) 000-0000',
      attachSubmitBtn: 'Choose file',
      attachCancelTitle: 'Cancel',
      attachPhoneError: 'Please provide a valid phone number.',
      networkConnecting: 'Connection issue. Reconnecting...',
      networkRetryBtn: 'Retry',
      networkRetryCountdown: 'Connection issue. Retry in {sec} sec...',
      networkFailed: 'Could not connect to server.',
      networkSending: 'Sending...',
      consentText: 'By clicking «Send», you agree to the processing of personal data.',
      fileUploadSizeLimit: 'File size must not exceed 20 MB',
      fileUploadLoading: 'Uploading {name}...',
      fileUploadError: 'Upload error: {error}',
      fileUploadFailedNetwork: 'Failed to upload file. Please check your internet connection.',
      emptyServerResponse: 'Empty server response',
      removeFileTitle: 'Delete file',
      fileFallback: 'File',
      previewAlt: 'Preview',
      consultantAvatarAlt: 'Assistant',
      photoAlt: 'Photo',
      documentFallback: 'Document',
      operatorNeededMsg: 'Thank you for reaching out! Your request has been recorded. Our team will contact you shortly.',
      proactiveDefaultMsg: 'I am online, feel free to ask any questions!',
      bannerContinueIn: 'Continue in {label}',
      bannerActionText: 'Open →',
      bannerContinueInMulti: 'Continue in:',
      waDefaultPreText: 'Hello! [ID:ref_{visitorId}]',
      prechatTgTitle: 'Chat in Telegram',
      prechatWaTitle: 'Chat in WhatsApp',
      prechatMaxTitle: 'Chat in MAX',
      prechatTgSub: 'typically replies in 2 min',
      prechatWaSub: 'online',
      prechatMaxSub: 'fast reply in MAX',
      prechatTgCta: 'Send in Telegram',
      prechatWaCta: 'Send in WhatsApp',
      prechatMaxCta: 'Continue to MAX',
      prechatNameLabel: 'Your name *',
      prechatNamePlaceholder: 'e.g., John',
      prechatPhoneLabel: 'Phone (optional)',
      prechatPhonePlaceholder: '+1 (555) 000-0000',
      prechatMsgLabel: 'Message *',
      prechatMsgPlaceholder: 'Type your question...',
      prechatMaxMsgPlaceholder: 'Type your question (we will copy it for MAX)...',
      prechatDefaultGreeting: 'Hello! Enter your name and question to start the chat.',
      prechatRequiredError: 'Please enter your name and message',
      prechatMaxClipboardHint: 'Your message will be copied to clipboard — just paste it in MAX',
      prechatFooterNote: 'Your messenger app will open with your inquiry',
      prechatPreparing: 'Opening...',
      prechatDefaultVisitorName: 'Visitor',
      prechatCloseTitle: 'Close',
    },
  };

  function normalizeLocale(raw) {
    if (!raw || typeof raw !== 'string') return 'ru';
    var lower = raw.trim().toLowerCase();
    if (lower === 'en' || lower.startsWith('en-') || lower.startsWith('en_')) return 'en';
    return 'ru';
  }

  function getScriptLocale() {
    try {
      var scr = getScriptElement();
      if (scr) {
        var attr = scr.getAttribute('data-locale') || scr.getAttribute('data-lang');
        if (attr) return normalizeLocale(attr);
      }
    } catch (e) {}
    return 'ru';
  }

  var currentLocale = getScriptLocale();

  function t(key, params) {
    var dict = I18N[currentLocale] || I18N.ru;
    var str = dict[key] !== undefined ? dict[key] : (I18N.ru[key] !== undefined ? I18N.ru[key] : key);
    if (params && typeof params === 'object') {
      for (var p in params) {
        if (Object.prototype.hasOwnProperty.call(params, p)) {
          str = str.replace(new RegExp('\{' + p + '\}', 'g'), String(params[p]));
        }
      }
    }
    return str;
  }

  // 3.1 Сбор метаданных текущей страницы (URL, title, pathname, referrer) с поддержкой iframe
  function getPageMetadata() {
    var pageUrl = '';
    var pageTitle = '';
    var pathname = '';
    var referrer = '';
    try {
      if (typeof window !== 'undefined') {
        var inIframe = false;
        try {
          inIframe = window.self !== window.top;
        } catch (e) {
          inIframe = true;
        }

        if (inIframe) {
          try {
            pageUrl = window.top.location.href;
            pageTitle = window.top.document.title;
            pathname = window.top.location.pathname;
            referrer = window.top.document.referrer;
          } catch (e) {
            pageUrl = document.referrer || window.location.href;
            pageTitle = document.title || '';
            pathname = window.location.pathname || '';
            referrer = '';
          }
        } else {
          pageUrl = window.location.href;
          pageTitle = document.title || '';
          pathname = window.location.pathname || '';
          referrer = document.referrer || '';
        }
      }
    } catch (e) {}

    return {
      pageUrl: pageUrl || (typeof window !== 'undefined' ? window.location.href : ''),
      pageTitle: (pageTitle || (typeof document !== 'undefined' ? document.title : '') || '').trim(),
      pathname: pathname || (typeof window !== 'undefined' ? window.location.pathname : '') || '',
      referrer: referrer || (typeof document !== 'undefined' ? document.referrer : '') || undefined,
    };
  }

  // 4. Стили виджета с поддержкой тем (Twenty Light Canvas по умолчанию), мобильных устройств и safe-area
  var styles = `
    .getvoxly-widget-wrapper {
      position: fixed !important;
      bottom: 20px !important;
      bottom: calc(20px + env(safe-area-inset-bottom, 0px)) !important;
      right: 20px !important;
      right: calc(20px + env(safe-area-inset-right, 0px)) !important;
      z-index: 2147483647 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      display: flex !important;
      align-items: center !important;
      flex-direction: row !important;
      gap: 12px !important;
      margin: 0 !important;
      padding: 0 !important;
      box-sizing: border-box !important;
      direction: ltr !important;
      pointer-events: auto !important;
      visibility: visible !important;
      opacity: 1 !important;
      --accent-color: #6366F1;
      --badge-color: #6366F1;
    }
    .getvoxly-widget-wrapper.position-left {
      right: auto !important;
      left: 20px !important;
      left: calc(20px + env(safe-area-inset-left, 0px)) !important;
      flex-direction: row-reverse !important;
    }
    .getvoxly-widget-wrapper * {
      box-sizing: border-box !important;
    }

    /* Эффекты привлечения внимания к кнопке (Attention Grabber System) */
    @keyframes getvoxly-shimmer-periodic {
      0% { transform: translate3d(-120%, -120%, 0) rotate(25deg); opacity: 0; }
      2% { opacity: 1; }
      16% { transform: translate3d(120%, 120%, 0) rotate(25deg); opacity: 1; }
      17%, 100% { transform: translate3d(120%, 120%, 0) rotate(25deg); opacity: 0; }
    }
    @keyframes getvoxly-shimmer-continuous {
      0% { transform: translate3d(-120%, -120%, 0) rotate(25deg); opacity: 0; }
      4% { opacity: 1; }
      96% { transform: translate3d(120%, 120%, 0) rotate(25deg); opacity: 1; }
      100% { transform: translate3d(120%, 120%, 0) rotate(25deg); opacity: 0; }
    }

    @keyframes getvoxly-pulse-ring-periodic {
      0% { transform: scale(0.96); opacity: 0.85; border-width: 2.5px; }
      18% { transform: scale(1.48); opacity: 0; border-width: 1px; }
      19%, 100% { transform: scale(1); opacity: 0; }
    }
    @keyframes getvoxly-pulse-ring-continuous {
      0% { transform: scale(0.96); opacity: 0.85; border-width: 2.5px; }
      100% { transform: scale(1.48); opacity: 0; border-width: 1px; }
    }
    @keyframes getvoxly-pulse-btn-periodic {
      0%, 20%, 100% { transform: scale(1); }
      8% { transform: scale(1.05); }
    }
    @keyframes getvoxly-pulse-btn-continuous {
      0%, 100% { transform: scale(1); }
      50% { transform: scale(1.05); }
    }

    @keyframes getvoxly-glow-periodic {
      0%, 22%, 100% {
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25) !important;
        filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.2)) !important;
      }
      11% {
        box-shadow: 0 0 32px var(--accent-color, #6366F1), 0 0 16px var(--accent-color, #6366F1) !important;
        filter: drop-shadow(0 0 20px var(--accent-color, #6366F1)) !important;
      }
    }
    @keyframes getvoxly-glow-continuous {
      0%, 100% {
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.25) !important;
        filter: drop-shadow(0 4px 10px rgba(0, 0, 0, 0.2)) !important;
      }
      50% {
        box-shadow: 0 0 32px var(--accent-color, #6366F1), 0 0 16px var(--accent-color, #6366F1) !important;
        filter: drop-shadow(0 0 20px var(--accent-color, #6366F1)) !important;
      }
    }

    @keyframes getvoxly-bounce-periodic {
      0%, 24%, 100% { transform: translateY(0); }
      7% { transform: translateY(-8px) scale(1.02); }
      13% { transform: translateY(0) scale(0.98); }
      17% { transform: translateY(-3px) scale(1.01); }
      20% { transform: translateY(0) scale(1); }
    }
    @keyframes getvoxly-bounce-continuous {
      0%, 100% { transform: translateY(0); }
      50% { transform: translateY(-6px); }
    }

    @keyframes getvoxly-mascot-shimmer-periodic {
      0%, 20%, 100% { filter: drop-shadow(0 10px 22px rgba(0, 0, 0, 0.35)) brightness(1); }
      10% { filter: drop-shadow(0 12px 28px var(--accent-color, #6366F1)) brightness(1.3); }
    }
    @keyframes getvoxly-mascot-shimmer-continuous {
      0%, 100% { filter: drop-shadow(0 10px 22px rgba(0, 0, 0, 0.35)) brightness(1); }
      50% { filter: drop-shadow(0 12px 28px var(--accent-color, #6366F1)) brightness(1.3); }
    }

    .getvoxly-widget-bubble {
      width: 60px !important;
      height: 60px !important;
      min-width: 60px !important;
      min-height: 60px !important;
      border-radius: 50% !important;
      background: var(--accent-color, #6366F1) !important;
      box-shadow: 0 8px 24px rgba(99, 102, 241, 0.35) !important;
      cursor: pointer !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: relative !important;
      transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.2s, background 0.2s !important;
      user-select: none !important;
      border: none !important;
      outline: none !important;
      visibility: visible !important;
      opacity: 1 !important;
    }

    /* Эффект: Shimmer */
    .getvoxly-widget-bubble.getvoxly-effect-shimmer {
      position: relative !important;
      overflow: hidden !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-shimmer::after {
      content: '' !important;
      position: absolute !important;
      top: -60% !important;
      left: -60% !important;
      width: 220% !important;
      height: 220% !important;
      background: linear-gradient(
        115deg,
        transparent 20%,
        rgba(255, 255, 255, 0) 35%,
        rgba(255, 255, 255, 0.7) 50%,
        rgba(255, 255, 255, 0) 65%,
        transparent 80%
      ) !important;
      transform: translate3d(-120%, -120%, 0) rotate(25deg) !important;
      pointer-events: none !important;
      z-index: 5 !important;
      animation: getvoxly-shimmer-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
      will-change: transform, opacity !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-shimmer.is-continuous::after {
      animation: getvoxly-shimmer-continuous 2.4s ease-in-out infinite !important;
    }

    /* Shimmer для Маскота */
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-shimmer {
      overflow: visible !important;
      animation: getvoxly-mascot-shimmer-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-shimmer.is-continuous {
      animation: getvoxly-mascot-shimmer-continuous 2.4s ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-shimmer::after {
      display: none !important;
    }

    /* Эффект: Pulse */
    .getvoxly-widget-bubble.getvoxly-effect-pulse {
      position: relative !important;
      overflow: visible !important;
      animation: getvoxly-pulse-btn-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
      will-change: transform !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-pulse.is-continuous {
      animation: getvoxly-pulse-btn-continuous 2.2s ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-pulse::before {
      content: '' !important;
      position: absolute !important;
      inset: -3px !important;
      border-radius: 50% !important;
      border: 2px solid var(--accent-color, #6366F1) !important;
      pointer-events: none !important;
      z-index: -1 !important;
      animation: getvoxly-pulse-ring-periodic var(--attention-duration, 6s) cubic-bezier(0.2, 0.8, 0.2, 1) infinite !important;
      will-change: transform, opacity !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-pulse.is-continuous::before {
      animation: getvoxly-pulse-ring-continuous 2.2s cubic-bezier(0.2, 0.8, 0.2, 1) infinite !important;
    }

    /* Эффект: Glow */
    .getvoxly-widget-bubble.getvoxly-effect-glow {
      position: relative !important;
      overflow: visible !important;
      animation: getvoxly-glow-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
      will-change: box-shadow, filter !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-glow.is-continuous {
      animation: getvoxly-glow-continuous 2.6s ease-in-out infinite !important;
    }

    /* Эффект: Bounce */
    .getvoxly-widget-bubble.getvoxly-effect-bounce {
      position: relative !important;
      animation: getvoxly-bounce-periodic var(--attention-duration, 6s) cubic-bezier(0.34, 1.56, 0.64, 1) infinite !important;
      will-change: transform !important;
    }
    .getvoxly-widget-bubble.getvoxly-effect-bounce.is-continuous {
      animation: getvoxly-bounce-continuous 2.8s ease-in-out infinite !important;
    }

    /* Специфика для маскота при bounce / glow / pulse */
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-bounce {
      animation: getvoxly-bounce-periodic var(--attention-duration, 6s) cubic-bezier(0.34, 1.56, 0.64, 1) infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-bounce.is-continuous {
      animation: getvoxly-bounce-continuous 2.8s ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-glow {
      animation: getvoxly-glow-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-glow.is-continuous {
      animation: getvoxly-glow-continuous 2.6s ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-pulse {
      animation: getvoxly-pulse-btn-periodic var(--attention-duration, 6s) ease-in-out infinite !important;
    }
    .getvoxly-widget-bubble.is-mascot.getvoxly-effect-pulse.is-continuous {
      animation: getvoxly-pulse-btn-continuous 2.2s ease-in-out infinite !important;
    }

    .getvoxly-widget-bubble:hover,
    .getvoxly-widget-bubble:hover::before,
    .getvoxly-widget-bubble:hover::after {
      animation: none !important;
    }
    .getvoxly-widget-bubble:hover {
      animation: none !important;
      transform: scale(1.06) !important;
      box-shadow: 0 12px 30px rgba(99, 102, 241, 0.45) !important;
    }
    .getvoxly-bubble-icon {
      display: flex !important;
      width: 100% !important;
      height: 100% !important;
      align-items: center !important;
      justify-content: center !important;
    }
    .getvoxly-bubble-close-icon {
      display: none !important;
      width: 100% !important;
      height: 100% !important;
      align-items: center !important;
      justify-content: center !important;
      color: #ffffff !important;
    }

    /* Когда чат открыт: кнопка превращается в аккуратную круглую кнопку-крестик, бейдж скрыт */
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-pill,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-mascot,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-photo {
      width: 56px !important;
      height: 56px !important;
      min-width: 56px !important;
      min-height: 56px !important;
      max-width: 56px !important;
      max-height: 56px !important;
      padding: 0 !important;
      border-radius: 50% !important;
      background: var(--accent-color, #6366F1) !important;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.25) !important;
      animation: none !important;
      overflow: hidden !important;
      gap: 0 !important;
      border: none !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      cursor: pointer !important;
    }
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble::before,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble::after,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-pill::before,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-pill::after,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-photo::before,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-photo::after {
      animation: none !important;
      display: none !important;
    }
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-bubble-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble .getvoxly-bubble-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-pill .getvoxly-bubble-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-mascot .getvoxly-bubble-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-photo .getvoxly-bubble-icon {
      display: none !important;
    }
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-bubble-dot,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-bubble-pill-dot {
      display: none !important;
    }
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-bubble-close-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble .getvoxly-bubble-close-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-pill .getvoxly-bubble-close-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-mascot .getvoxly-bubble-close-icon,
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-widget-bubble.is-photo .getvoxly-bubble-close-icon {
      display: flex !important;
      width: 100% !important;
      height: 100% !important;
      align-items: center !important;
      justify-content: center !important;
    }
    .getvoxly-widget-wrapper.is-chat-open .getvoxly-chat-badge {
      display: none !important;
      opacity: 0 !important;
      visibility: hidden !important;
      pointer-events: none !important;
    }

    /* Формат кнопки-капсулы (Информативная плашка с аватаром, именем и статусом «Онлайн») */
    .getvoxly-widget-bubble.is-pill {
      display: inline-flex !important;
      align-items: center !important;
      width: auto !important;
      min-width: 0 !important;
      max-width: 340px !important;
      height: 56px !important;
      min-height: 56px !important;
      border-radius: 9999px !important;
      padding: 5px 20px 5px 6px !important;
      gap: 11px !important;
      background: var(--accent-color, #4a38f5) !important;
      box-shadow: 0 10px 25px rgba(0, 0, 0, 0.22) !important;
      cursor: pointer !important;
      overflow: hidden !important;
      border: none !important;
      user-select: none !important;
      -webkit-user-select: none !important;
      transition: transform 0.2s ease, box-shadow 0.2s ease !important;
    }
    @media (max-width: 440px) {
      .getvoxly-widget-bubble.is-pill {
        max-width: calc(100vw - 36px) !important;
        padding: 5px 14px 5px 6px !important;
        gap: 8px !important;
      }
    }
    .getvoxly-widget-bubble.is-pill:hover {
      transform: scale(1.03) !important;
      box-shadow: 0 14px 30px rgba(0, 0, 0, 0.3) !important;
    }
    .getvoxly-widget-wrapper:not(.is-chat-open) .getvoxly-widget-bubble.is-pill .getvoxly-bubble-icon {
      display: flex !important;
      align-items: center !important;
      gap: 11px !important;
      width: 100% !important;
      height: 100% !important;
    }
    .getvoxly-bubble-pill-avatar-wrap {
      position: relative !important;
      width: 44px !important;
      height: 44px !important;
      min-width: 44px !important;
      min-height: 44px !important;
      max-width: 44px !important;
      max-height: 44px !important;
      border-radius: 50% !important;
      border: 2px solid #ffffff !important;
      background: #ffffff !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.15) !important;
      overflow: visible !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-bubble-pill-avatar-inner {
      width: 100% !important;
      height: 100% !important;
      border-radius: 50% !important;
      overflow: hidden !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      background: #ffffff !important;
      position: relative !important;
    }
    .getvoxly-bubble-pill-avatar-wrap .getvoxly-mascot-sprite,
    .getvoxly-bubble-pill-mascot-sprite {
      width: 100% !important;
      height: 100% !important;
      min-width: 100% !important;
      min-height: 100% !important;
      max-width: 100% !important;
      max-height: 100% !important;
      border-radius: 50% !important;
      background-size: 300% 300% !important;
      background-position: 50% 50% !important;
      background-repeat: no-repeat !important;
      background-color: transparent !important;
      image-rendering: -webkit-optimize-contrast !important;
      display: block !important;
      pointer-events: none !important;
      position: static !important;
      transform: none !important;
      margin: 0 !important;
    }
    .getvoxly-bubble-pill-avatar-img {
      width: 100% !important;
      height: 100% !important;
      min-width: 100% !important;
      min-height: 100% !important;
      max-width: 100% !important;
      max-height: 100% !important;
      aspect-ratio: 1 / 1 !important;
      border-radius: 50% !important;
      object-fit: cover !important;
      display: block !important;
      background: #ffffff !important;
      -webkit-user-drag: none !important;
      user-select: none !important;
    }
    .getvoxly-bubble-pill-dot {
      position: absolute !important;
      bottom: -1px !important;
      right: -1px !important;
      width: 12px !important;
      height: 12px !important;
      background: #10b981 !important;
      border: 2px solid #ffffff !important;
      border-radius: 50% !important;
      z-index: 5 !important;
      box-shadow: 0 0 5px rgba(16, 185, 129, 0.6) !important;
    }
    .getvoxly-bubble-pill-text {
      display: flex !important;
      flex-direction: column !important;
      justify-content: center !important;
      text-align: left !important;
      min-width: 0 !important;
      line-height: 1.2 !important;
    }
    .getvoxly-bubble-pill-name {
      color: #ffffff !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
      font-size: 14px !important;
      font-weight: 700 !important;
      line-height: 1.25 !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      letter-spacing: -0.01em !important;
    }
    .getvoxly-bubble-pill-status {
      color: rgba(255, 255, 255, 0.92) !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif !important;
      font-size: 12px !important;
      font-weight: 500 !important;
      line-height: 1.2 !important;
      white-space: nowrap !important;
    }

    /* Поддержка режима уменьшения движения (prefers-reduced-motion) */
    @media (prefers-reduced-motion: reduce) {
      .getvoxly-widget-bubble,
      .getvoxly-widget-bubble::before,
      .getvoxly-widget-bubble::after {
        animation: none !important;
        transform: none !important;
        transition: none !important;
      }
    }

    .getvoxly-widget-bubble.is-photo {
      width: 60px !important;
      height: 60px !important;
      min-width: 60px !important;
      min-height: 60px !important;
      border-radius: 50% !important;
      padding: 0 !important;
      background: #ffffff !important;
      border: 2px solid #ffffff !important;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2) !important;
      overflow: visible !important;
      position: relative !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    .getvoxly-widget-bubble.is-photo:hover {
      transform: scale(1.06) !important;
      box-shadow: 0 12px 30px rgba(0, 0, 0, 0.28) !important;
    }
    .getvoxly-bubble-photo-wrap {
      position: relative !important;
      width: 100% !important;
      height: 100% !important;
      border-radius: 50% !important;
      overflow: hidden !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      background: #ffffff !important;
    }
    .getvoxly-bubble-photo-img {
      width: 100% !important;
      height: 100% !important;
      min-width: 100% !important;
      min-height: 100% !important;
      max-width: 100% !important;
      max-height: 100% !important;
      aspect-ratio: 1 / 1 !important;
      object-fit: cover !important;
      border-radius: 50% !important;
      display: block !important;
      background: #ffffff !important;
      -webkit-user-drag: none !important;
      user-select: none !important;
    }
    .getvoxly-widget-bubble.is-photo .getvoxly-bubble-dot {
      position: absolute !important;
      bottom: -1px !important;
      right: -1px !important;
      width: 14px !important;
      height: 14px !important;
      border-radius: 50% !important;
      background: #10b981 !important;
      border: 2px solid #ffffff !important;
      box-shadow: 0 0 6px rgba(16, 185, 129, 0.6) !important;
      z-index: 10 !important;
    }
    .getvoxly-widget-bubble.is-mascot {
      background: transparent !important;
      box-shadow: none !important;
      animation: none !important;
      overflow: visible !important;
      width: 66px !important;
      height: 66px !important;
      min-width: 66px !important;
      min-height: 66px !important;
    }
    .getvoxly-mascot-wrap {
      width: 66px !important;
      height: 66px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      position: relative !important;
      filter: drop-shadow(0 10px 22px rgba(0, 0, 0, 0.35)) !important;
      transition: transform 0.15s ease-out !important;
    }
    .getvoxly-mascot-wrap:hover {
      transform: scale(1.08) !important;
    }
    .getvoxly-mascot-wrap.squashing {
      animation: getvoxly-squash 0.35s ease-out !important;
    }
    .getvoxly-mascot-sprite {
      width: 64px !important;
      height: 64px !important;
      background-repeat: no-repeat !important;
      background-size: 300% 300% !important;
      background-position: 50% 50%;
      background-color: rgba(99, 102, 241, 0.12) !important;
      image-rendering: -webkit-optimize-contrast !important;
      user-select: none !important;
      -webkit-user-drag: none !important;
      pointer-events: none !important;
      border-radius: 50% !important;
    }
    @keyframes getvoxly-squash {
      0% { transform: scale(1, 1); }
      30% { transform: scale(1.18, 0.82); }
      60% { transform: scale(0.92, 1.08); }
      100% { transform: scale(1, 1); }
    }

    @keyframes getvoxly-cursor-blink {
      0%, 100% { opacity: 1; }
      50% { opacity: 0; }
    }

    .getvoxly-typing-cursor {
      display: inline-block;
      margin-left: 2px;
      font-weight: bold;
      animation: getvoxly-cursor-blink 0.8s infinite;
      color: #111111;
      user-select: none;
    }

    .getvoxly-chat-badge {
      position: relative !important;
      right: auto !important;
      left: auto !important;
      top: auto !important;
      transform: none !important;
      background: var(--badge-color, #6366F1) !important;
      color: #ffffff !important;
      padding: 7px 14px !important;
      font-size: 13px !important;
      border-radius: 10px !important;
      font-weight: 600 !important;
      white-space: normal !important;
      word-break: break-word !important;
      overflow-wrap: break-word !important;
      line-height: 1.35 !important;
      text-align: center !important;
      justify-content: center !important;
      max-width: min(calc(100vw - 100px), 260px) !important;
      min-width: 60px !important;
      width: max-content !important;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.25) !important;
      pointer-events: auto !important;
      cursor: pointer !important;
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      transition: opacity 0.25s cubic-bezier(0.4, 0, 0.2, 1), transform 0.25s cubic-bezier(0.4, 0, 0.2, 1) !important;
      visibility: visible !important;
      opacity: 1 !important;
      overflow: visible !important;
      z-index: 10 !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-chat-badge.is-animating {
      opacity: 0 !important;
      transform: translateY(-6px) scale(0.95) !important;
    }
    .position-left .getvoxly-chat-badge {
      right: auto !important;
      left: auto !important;
    }
    .getvoxly-chat-badge::after {
      content: '' !important;
      position: absolute !important;
      top: 50% !important;
      right: -6px !important;
      transform: translateY(-50%) !important;
      border-width: 6px 0 6px 6px !important;
      border-style: solid !important;
      border-color: transparent transparent transparent var(--badge-color, #6366F1) !important;
    }
    .position-left .getvoxly-chat-badge::after {
      right: auto !important;
      left: -6px !important;
      border-width: 6px 6px 6px 0 !important;
      border-style: solid !important;
      border-color: transparent var(--badge-color, #6366F1) transparent transparent !important;
    }

    /* Позиционирование бейджа СВЕРХУ для капсулы (Информативная капсула) */
    .getvoxly-widget-wrapper.has-pill .getvoxly-chat-badge {
      position: absolute !important;
      bottom: calc(100% + 10px) !important;
      right: 0 !important;
      left: auto !important;
      top: auto !important;
      transform: none !important;
      white-space: normal !important;
      word-break: break-word !important;
      overflow-wrap: break-word !important;
      line-height: 1.35 !important;
      text-align: center !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      max-width: min(calc(100vw - 32px), 260px) !important;
      min-width: 60px !important;
      width: max-content !important;
      padding: 7px 14px !important;
      box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2) !important;
      margin: 0 !important;
    }
    .getvoxly-widget-wrapper.has-pill .getvoxly-chat-badge.is-animating {
      opacity: 0 !important;
      transform: translateY(-6px) scale(0.95) !important;
    }
    .getvoxly-widget-wrapper.has-pill .getvoxly-chat-badge::after {
      content: '' !important;
      position: absolute !important;
      top: 100% !important;
      right: 48px !important;
      left: auto !important;
      bottom: auto !important;
      transform: none !important;
      width: 0 !important;
      height: 0 !important;
      border-width: 6px 6px 0 6px !important;
      border-style: solid !important;
      border-color: var(--badge-color, #6366F1) transparent transparent transparent !important;
    }
    .getvoxly-widget-wrapper.has-pill.position-left .getvoxly-chat-badge {
      left: 0 !important;
      right: auto !important;
      transform: none !important;
    }
    .getvoxly-widget-wrapper.has-pill.position-left .getvoxly-chat-badge::after {
      top: 100% !important;
      left: 48px !important;
      right: auto !important;
      bottom: auto !important;
      transform: none !important;
      border-width: 6px 6px 0 6px !important;
      border-style: solid !important;
      border-color: var(--badge-color, #6366F1) transparent transparent transparent !important;
    }

    /* Окно диалога (Светлая тема по умолчанию Twenty Light Canvas) */
    .getvoxly-widget-window {
      position: fixed !important;
      bottom: calc(88px + env(safe-area-inset-bottom, 0px)) !important;
      right: calc(20px + env(safe-area-inset-right, 0px)) !important;
      width: 380px !important;
      max-width: calc(100vw - 32px) !important;
      height: 580px !important;
      max-height: calc(100vh - 120px) !important;
      background: #ffffff !important;
      color: #111111 !important;
      border-radius: 16px !important;
      box-shadow: 0 20px 48px rgba(0, 0, 0, 0.18) !important;
      border: 1px solid #e5e5e5 !important;
      display: none;
      flex-direction: column !important;
      overflow: hidden !important;
      z-index: 2147483647 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      box-sizing: border-box !important;
      direction: ltr !important;
      --accent-color: #6366F1;
    }
    .getvoxly-widget-window * {
      box-sizing: border-box !important;
    }
    .getvoxly-widget-window.position-left {
      right: auto !important;
      left: calc(20px + env(safe-area-inset-left, 0px)) !important;
    }
    .getvoxly-widget-window.is-expanded {
      width: 680px !important;
      max-width: calc(100vw - 40px) !important;
      height: 720px !important;
      max-height: calc(100vh - 100px) !important;
    }

    /* Тёмная тема (если явно задана в настройках) */
    .getvoxly-widget-window.is-dark-theme {
      background: #111111 !important;
      color: #f8fafc !important;
      border-color: #27272a !important;
      box-shadow: 0 20px 48px rgba(0, 0, 0, 0.45) !important;
    }

    @media (max-width: 640px) {
      .getvoxly-header-expand {
        display: none !important;
      }
      /* На мобильных при открытом чате скрываем плавающую круглую кнопку вызова */
      .getvoxly-widget-wrapper.is-chat-open {
        display: none !important;
      }
      .getvoxly-widget-window {
        position: fixed !important;
        top: 0 !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        width: 100vw !important;
        max-width: 100vw !important;
        height: 100% !important;
        height: 100dvh !important;
        max-height: 100% !important;
        max-height: 100dvh !important;
        border-radius: 0 !important;
        border: none !important;
        box-shadow: none !important;
        margin: 0 !important;
      }
      .getvoxly-header {
        border-radius: 0 !important;
        padding-top: calc(12px + env(safe-area-inset-top, 0px)) !important;
        padding-bottom: 12px !important;
        padding-left: calc(14px + env(safe-area-inset-left, 0px)) !important;
        padding-right: calc(14px + env(safe-area-inset-right, 0px)) !important;
      }
      .getvoxly-header-close {
        width: 36px !important;
        height: 36px !important;
        padding: 0 !important;
        background: rgba(0, 0, 0, 0.15) !important;
        border-radius: 8px !important;
      }
      .getvoxly-messages {
        padding: 12px !important;
      }
      .getvoxly-textarea {
        font-size: 16px !important; /* Предотвращает нежелательный зум страницы в iOS Safari */
        line-height: 20px !important;
      }
      .getvoxly-input-area {
        padding-left: calc(12px + env(safe-area-inset-left, 0px)) !important;
        padding-right: calc(12px + env(safe-area-inset-right, 0px)) !important;
      }
      .getvoxly-consent {
        padding-bottom: calc(8px + env(safe-area-inset-bottom, 0px)) !important;
      }
    }

    /* Шапка виджета: цвет акцента, аватар консультанта, статус онлайн и крестик */
    .getvoxly-header {
      background: var(--accent-color, #6366F1) !important;
      color: #ffffff !important;
      padding: 12px 14px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      box-shadow: 0 2px 8px rgba(0, 0, 0, 0.12) !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-header-left {
      display: flex !important;
      align-items: center !important;
      gap: 10px !important;
      min-width: 0 !important;
      flex: 1 !important;
    }
    .getvoxly-header-avatar {
      width: 36px !important;
      height: 36px !important;
      border-radius: 50% !important;
      background: rgba(0, 0, 0, 0.15) !important;
      position: relative !important;
      flex-shrink: 0 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      overflow: visible !important;
    }
    .getvoxly-header-avatar-inner {
      width: 36px !important;
      height: 36px !important;
      border-radius: 50% !important;
      overflow: hidden !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
    }
    .getvoxly-header-status-dot {
      position: absolute !important;
      right: -1px !important;
      bottom: -1px !important;
      width: 10px !important;
      height: 10px !important;
      border-radius: 50% !important;
      background: #10b981 !important;
      border: 2px solid #ffffff !important;
      z-index: 3 !important;
    }
    .getvoxly-header-info {
      min-width: 0 !important;
      flex: 1 !important;
    }
    .getvoxly-header-name {
      font-size: 13px !important;
      font-weight: 700 !important;
      line-height: 1.25 !important;
      color: #ffffff !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .getvoxly-header-sub {
      font-size: 11px !important;
      font-weight: 500 !important;
      opacity: 0.85 !important;
      line-height: 1.2 !important;
      color: #ffffff !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .getvoxly-header-actions {
      display: flex !important;
      align-items: center !important;
      gap: 2px !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-header-btn {
      background: transparent !important;
      border: none !important;
      color: #ffffff !important;
      cursor: pointer !important;
      padding: 6px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 6px !important;
      transition: background 0.15s !important;
      flex-shrink: 0 !important;
      line-height: 1 !important;
    }
    .getvoxly-header-btn:hover {
      background: rgba(0, 0, 0, 0.15) !important;
    }
    .getvoxly-header-close {
      background: transparent !important;
      border: none !important;
      color: #ffffff !important;
      cursor: pointer !important;
      padding: 6px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 50% !important;
      transition: background 0.15s !important;
      flex-shrink: 0 !important;
      line-height: 1 !important;
    }
    .getvoxly-header-close:hover {
      background: rgba(0, 0, 0, 0.15) !important;
    }

    /* Баннер перехода в мессенджеры */
    .getvoxly-messenger-container {
      border-bottom: 1px solid #e5e5e5 !important;
      flex-shrink: 0 !important;
    }
    .is-dark-theme .getvoxly-messenger-container {
      border-bottom-color: #27272a !important;
    }

    .getvoxly-msg-banner-single {
      padding: 8px 14px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 10px !important;
      font-size: 12px !important;
      text-decoration: none !important;
      cursor: pointer !important;
      transition: opacity 0.15s, background 0.15s !important;
    }
    .getvoxly-msg-banner-single:hover {
      opacity: 0.9 !important;
    }
    .getvoxly-msg-banner-single.is-telegram {
      background: rgba(2, 132, 199, 0.08) !important;
      border-bottom: 1px solid rgba(2, 132, 199, 0.2) !important;
      color: #0284c7 !important;
    }
    .getvoxly-msg-banner-single.is-whatsapp {
      background: rgba(22, 163, 74, 0.08) !important;
      border-bottom: 1px solid rgba(22, 163, 74, 0.2) !important;
      color: #15803d !important;
    }
    .getvoxly-msg-banner-single.is-max {
      background: rgba(99, 102, 241, 0.08) !important;
      border-bottom: 1px solid rgba(99, 102, 241, 0.2) !important;
      color: #4f46e5 !important;
    }
    .getvoxly-msg-banner-left {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      min-width: 0 !important;
    }
    .getvoxly-msg-banner-title {
      font-weight: 600 !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
    }
    .getvoxly-msg-banner-action {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif !important;
      font-size: 11px !important;
      font-weight: 600 !important;
      padding: 3px 9px !important;
      border-radius: 4px !important;
      white-space: nowrap !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 3px !important;
      color: #ffffff !important;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08) !important;
      letter-spacing: 0.01em !important;
    }
    .getvoxly-msg-banner-single.is-telegram .getvoxly-msg-banner-action { background: #0284c7 !important; }
    .getvoxly-msg-banner-single.is-whatsapp .getvoxly-msg-banner-action { background: #16a34a !important; }
    .getvoxly-msg-banner-single.is-max .getvoxly-msg-banner-action { background: #6366f1 !important; }

    .getvoxly-msg-bar-multi {
      padding: 7px 12px !important;
      background: #fafafa !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      gap: 6px !important;
    }
    .is-dark-theme .getvoxly-msg-bar-multi {
      background: #18181b !important;
    }
    .getvoxly-msg-bar-title {
      font-size: 11px !important;
      font-weight: 600 !important;
      color: #888888 !important;
      white-space: nowrap !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-msg-buttons-row {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      flex-wrap: wrap !important;
      justify-content: flex-end !important;
    }
    .getvoxly-msg-btn-pill {
      color: #ffffff !important;
      padding: 3px 8px !important;
      border-radius: 4px !important;
      font-weight: 500 !important;
      font-size: 10px !important;
      display: inline-flex !important;
      align-items: center !important;
      gap: 4px !important;
      text-decoration: none !important;
      cursor: pointer !important;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08) !important;
      transition: transform 0.1s ease, opacity 0.1s ease !important;
    }
    .getvoxly-msg-btn-pill:hover {
      transform: scale(1.04) !important;
      opacity: 0.95 !important;
    }
    .getvoxly-msg-btn-pill.btn-telegram { background: #0284c7 !important; }
    .getvoxly-msg-btn-pill.btn-whatsapp { background: #16a34a !important; }
    .getvoxly-msg-btn-pill.btn-max { background: #6366f1 !important; }

    /* Область сообщений */
    .getvoxly-messages {
      flex: 1 1 0% !important;
      min-height: 0 !important;
      padding: 14px 14px 10px 14px !important;
      overflow-y: auto !important;
      -webkit-overflow-scrolling: touch !important;
      overscroll-behavior: contain !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 12px !important;
      background: #ffffff !important;
    }
    .getvoxly-messages::after {
      content: '' !important;
      display: block !important;
      height: 8px !important;
      flex-shrink: 0 !important;
    }
    .is-dark-theme .getvoxly-messages {
      background: #111111 !important;
    }

    .getvoxly-msg-row {
      display: flex !important;
      width: 100% !important;
    }
    .getvoxly-msg-row-bot {
      align-items: flex-start !important;
      gap: 8px !important;
      max-width: 90% !important;
    }
    .getvoxly-msg-row-user {
      justify-content: flex-end !important;
      align-self: flex-end !important;
      max-width: 82% !important;
    }
    .getvoxly-msg-bot-avatar {
      width: 28px !important;
      height: 28px !important;
      border-radius: 50% !important;
      background: var(--accent-color, #6366F1) !important;
      flex-shrink: 0 !important;
      overflow: hidden !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      margin-top: 2px !important;
      color: #ffffff !important;
    }
    .getvoxly-msg-bot-content {
      flex: 1 !important;
      min-width: 0 !important;
    }
    .getvoxly-msg-bot-author {
      font-size: 10px !important;
      font-weight: 600 !important;
      color: #888888 !important;
      margin-bottom: 2px !important;
    }

    .getvoxly-msg {
      padding: 10px 14px !important;
      font-size: 13px !important;
      line-height: 1.45 !important;
      word-break: break-word !important;
      white-space: pre-wrap !important;
    }
    .getvoxly-msg-bot {
      background: #f5f5f5 !important;
      color: #111111 !important;
      border: 1px solid #e5e5e5 !important;
      border-radius: 16px !important;
      border-top-left-radius: 4px !important;
    }
    .is-dark-theme .getvoxly-msg-bot {
      background: #18181b !important;
      color: #e4e4e7 !important;
      border-color: #27272a !important;
    }
    .getvoxly-msg-user {
      background: var(--accent-color, #6366F1) !important;
      color: #ffffff !important;
      font-weight: 500 !important;
      border-radius: 16px !important;
      border-top-right-radius: 4px !important;
    }

    /* Прикрепление файлов и превью */
    .getvoxly-attach-btn {
      background: transparent !important;
      border: none !important;
      color: #888888 !important;
      cursor: pointer !important;
      padding: 0 !important;
      width: 30px !important;
      height: 30px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 6px !important;
      transition: color 0.15s, background 0.15s !important;
      flex-shrink: 0 !important;
      line-height: 1 !important;
    }
    .getvoxly-attach-btn:hover {
      color: var(--accent-color, #4a38f5) !important;
      background: rgba(0, 0, 0, 0.04) !important;
    }
    .is-dark-theme .getvoxly-attach-btn:hover {
      background: rgba(255, 255, 255, 0.08) !important;
      color: #ffffff !important;
    }
    .getvoxly-attachment-preview {
      margin-bottom: 8px !important;
    }
    .getvoxly-preview-card {
      display: flex !important;
      align-items: center !important;
      gap: 8px !important;
      padding: 6px 10px !important;
      background: #ffffff !important;
      border: 1px solid #e5e5e5 !important;
      border-radius: 8px !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.05) !important;
    }
    .is-dark-theme .getvoxly-preview-card {
      background: #18181b !important;
      border-color: #27272a !important;
    }
    .getvoxly-preview-thumb {
      width: 32px !important;
      height: 32px !important;
      border-radius: 4px !important;
      object-fit: cover !important;
      flex-shrink: 0 !important;
      background: #f5f5f5 !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      color: #666666 !important;
      overflow: hidden !important;
    }
    .getvoxly-preview-info {
      flex: 1 !important;
      min-width: 0 !important;
    }
    .getvoxly-preview-name {
      font-size: 12px !important;
      font-weight: 600 !important;
      color: #111111 !important;
      white-space: nowrap !important;
      overflow: hidden !important;
      text-overflow: ellipsis !important;
      line-height: 1.3 !important;
    }
    .is-dark-theme .getvoxly-preview-name {
      color: #f1f5f9 !important;
    }
    .getvoxly-preview-size {
      font-size: 10px !important;
      color: #888888 !important;
    }
    .getvoxly-preview-remove {
      background: transparent !important;
      border: none !important;
      color: #888888 !important;
      cursor: pointer !important;
      padding: 4px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      border-radius: 4px !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-preview-remove:hover {
      color: #e11d48 !important;
      background: rgba(225, 29, 72, 0.08) !important;
    }

    /* Отображение вложений в сообщении */
    .getvoxly-msg-attachment {
      margin-bottom: 6px !important;
    }
    .getvoxly-msg-img {
      max-width: 100% !important;
      max-height: 220px !important;
      border-radius: 10px !important;
      display: block !important;
      cursor: pointer !important;
      transition: opacity 0.15s !important;
    }
    .getvoxly-msg-img:hover {
      opacity: 0.95 !important;
    }
    .getvoxly-msg-video {
      max-width: 100% !important;
      max-height: 240px !important;
      border-radius: 10px !important;
      display: block !important;
    }
    .getvoxly-msg-file-link {
      display: inline-flex !important;
      align-items: center !important;
      gap: 6px !important;
      padding: 6px 10px !important;
      background: rgba(0, 0, 0, 0.06) !important;
      border-radius: 8px !important;
      text-decoration: none !important;
      color: inherit !important;
      font-size: 12px !important;
      font-weight: 500 !important;
      word-break: break-all !important;
    }
    .getvoxly-msg-user .getvoxly-msg-file-link {
      background: rgba(255, 255, 255, 0.2) !important;
      color: #ffffff !important;
    }

    /* Inline Attach Gate */
    .getvoxly-attach-gate {
      padding: 8px 10px !important;
      margin-bottom: 8px !important;
      background: #ffffff !important;
      border: 1px solid #e5e5e5 !important;
      border-radius: 10px !important;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.05) !important;
    }
    .is-dark-theme .getvoxly-attach-gate {
      background: #18181b !important;
      border-color: #27272a !important;
      color: #f1f5f9 !important;
    }
    .getvoxly-attach-gate-header {
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      margin-bottom: 6px !important;
    }
    .getvoxly-attach-gate-text {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
      font-size: 11.5px !important;
      font-weight: 600 !important;
      color: #334155 !important;
    }
    .is-dark-theme .getvoxly-attach-gate-text {
      color: #cbd5e1 !important;
    }
    .getvoxly-attach-gate-text svg {
      color: var(--accent-color, #4a38f5) !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-attach-cancel-btn {
      width: 20px !important;
      height: 20px !important;
      background: transparent !important;
      border: none !important;
      color: #888888 !important;
      cursor: pointer !important;
      border-radius: 4px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      flex-shrink: 0 !important;
      padding: 0 !important;
      transition: color 0.15s, background-color 0.15s !important;
    }
    .getvoxly-attach-cancel-btn:hover {
      color: #111111 !important;
      background: #f1f5f9 !important;
    }
    .is-dark-theme .getvoxly-attach-cancel-btn:hover {
      color: #ffffff !important;
      background: #27272a !important;
    }
    .getvoxly-attach-gate-row {
      display: flex !important;
      align-items: center !important;
      gap: 6px !important;
    }
    .getvoxly-attach-phone-input {
      flex: 1 1 auto !important;
      min-width: 0 !important;
      height: 32px !important;
      padding: 0 10px !important;
      font-size: 12.5px !important;
      border: 1px solid #e5e5e5 !important;
      border-radius: 6px !important;
      background: #ffffff !important;
      color: #111111 !important;
      outline: none !important;
      transition: border-color 0.15s, box-shadow 0.15s !important;
    }
    .is-dark-theme .getvoxly-attach-phone-input {
      background: #111111 !important;
      border-color: #27272a !important;
      color: #f1f5f9 !important;
    }
    .getvoxly-attach-phone-input:focus {
      border-color: var(--accent-color, #4a38f5) !important;
      box-shadow: 0 0 0 2px rgba(74, 56, 245, 0.15) !important;
    }
    .getvoxly-attach-submit-btn {
      height: 32px !important;
      padding: 0 12px !important;
      background: var(--accent-color, #4a38f5) !important;
      color: #ffffff !important;
      border: none !important;
      border-radius: 6px !important;
      font-size: 12px !important;
      font-weight: 600 !important;
      cursor: pointer !important;
      white-space: nowrap !important;
      flex-shrink: 0 !important;
      transition: opacity 0.15s !important;
    }
    .getvoxly-attach-submit-btn:hover {
      opacity: 0.92 !important;
    }
    .getvoxly-attach-gate-error {
      margin-top: 5px !important;
      font-size: 11px !important;
      color: #e11d48 !important;
      font-weight: 500 !important;
    }
    .getvoxly-network-status {
      display: none;
      align-items: center;
      gap: 6px;
      padding: 6px 10px;
      margin: 0 12px 6px 12px;
      background: #fffbeb !important;
      border: 1px solid #fef08a !important;
      border-radius: 6px !important;
      font-size: 11px !important;
      color: #92400e !important;
      line-height: 1.3 !important;
      animation: getvoxly-fade-in 0.2s ease-out;
    }
    .is-dark-theme .getvoxly-network-status {
      background: #2a2010 !important;
      border-color: #854d0e !important;
      color: #fde047 !important;
    }
    .getvoxly-network-icon {
      display: inline-flex;
      align-items: center;
      color: #d97706;
      flex-shrink: 0;
    }
    .getvoxly-network-text {
      flex: 1 1 auto;
      min-width: 0;
    }
    .getvoxly-network-retry-btn {
      background: #fef3c7 !important;
      border: 1px solid #fde68a !important;
      border-radius: 4px !important;
      padding: 2px 8px !important;
      font-size: 11px !important;
      font-weight: 600 !important;
      color: #78350f !important;
      cursor: pointer !important;
      flex-shrink: 0 !important;
      transition: background-color 0.15s !important;
    }
    .is-dark-theme .getvoxly-network-retry-btn {
      background: #451a03 !important;
      border-color: #78350f !important;
      color: #fef08a !important;
    }
    .getvoxly-network-retry-btn:hover {
      background: #fde68a !important;
    }


    /* Поле ввода */
    .getvoxly-input-area {
      padding: 10px 12px 6px !important;
      background: #fafafa !important;
      border-top: 1px solid #e5e5e5 !important;
      flex-shrink: 0 !important;
    }
    .is-dark-theme .getvoxly-input-area {
      background: #18181b !important;
      border-top-color: #27272a !important;
    }
    .getvoxly-input-wrapper {
      display: flex !important;
      align-items: flex-end !important;
      gap: 8px !important;
      background: #ffffff !important;
      border: 1px solid #e5e5e5 !important;
      border-radius: 12px !important;
      padding: 6px 8px 6px 10px !important;
      transition: border-color 0.15s !important;
    }
    .is-dark-theme .getvoxly-input-wrapper {
      background: #111111 !important;
      border-color: #27272a !important;
    }
    .getvoxly-input-wrapper:focus-within {
      border-color: var(--accent-color, #6366F1) !important;
    }
    .getvoxly-textarea {
      flex: 1 !important;
      background: transparent !important;
      border: none !important;
      color: #111111 !important;
      padding: 5px 0 !important;
      font-size: 13px !important;
      font-family: inherit !important;
      resize: none !important;
      min-height: 20px !important;
      max-height: 120px !important;
      outline: none !important;
      line-height: 20px !important;
      box-sizing: border-box !important;
      overflow-y: hidden;
      margin: 0 !important;
    }
    .getvoxly-textarea::-webkit-scrollbar {
      width: 4px !important;
    }
    .getvoxly-textarea::-webkit-scrollbar-track {
      background: transparent !important;
    }
    .getvoxly-textarea::-webkit-scrollbar-thumb {
      background: #d4d4d8 !important;
      border-radius: 4px !important;
    }
    .is-dark-theme .getvoxly-textarea::-webkit-scrollbar-thumb {
      background: #3f3f46 !important;
    }
    .is-dark-theme .getvoxly-textarea {
      color: #f1f5f9 !important;
    }
    .getvoxly-send-btn {
      background: var(--accent-color, #6366F1) !important;
      color: #ffffff !important;
      border: none !important;
      border-radius: 8px !important;
      width: 30px !important;
      height: 30px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      cursor: pointer !important;
      transition: transform 0.1s ease, opacity 0.15s !important;
      flex-shrink: 0 !important;
    }
    .getvoxly-send-btn:hover {
      transform: scale(1.05) !important;
    }
    .getvoxly-send-btn:active {
      transform: scale(0.95) !important;
    }
    .getvoxly-send-btn:disabled {
      opacity: 0.5 !important;
      cursor: not-allowed !important;
    }
    .getvoxly-typing {
      font-size: 11.5px !important;
      color: #888888 !important;
      font-style: italic !important;
      padding: 4px 6px 4px !important;
      display: none;
      align-self: flex-start !important;
      flex-shrink: 0 !important;
      line-height: 1.4 !important;
      animation: getvoxly-fade-in 0.15s ease-out !important;
    }
    .is-dark-theme .getvoxly-typing {
      color: #a1a1aa !important;
    }
    .getvoxly-consent {
      background: #fafafa !important;
      font-size: 10px !important;
      color: #888888 !important;
      text-align: center !important;
      padding: 2px 12px 6px !important;
      line-height: 1.25 !important;
      user-select: none !important;
    }
    .is-dark-theme .getvoxly-consent {
      background: #18181b !important;
      color: #71717a !important;
    }

    /* ------------------------------------------------------------- */
    /* Двухшаговый нативный Pre-Chat Модал (WhatsApp & Telegram)     */
    /* ------------------------------------------------------------- */
    .getvoxly-prechat-overlay {
      position: absolute !important;
      top: 0 !important;
      left: 0 !important;
      right: 0 !important;
      bottom: 0 !important;
      background: rgba(0, 0, 0, 0.45) !important;
      z-index: 9999 !important;
      display: none !important;
      flex-direction: column !important;
      justify-content: flex-end !important;
      backdrop-filter: blur(2px) !important;
      animation: getvoxly-fade-in 0.18s ease-out !important;
      pointer-events: none !important;
    }
    .getvoxly-prechat-overlay.is-open {
      display: flex !important;
      pointer-events: auto !important;
    }
    .getvoxly-prechat-card {
      background: #ffffff !important;
      border-radius: 16px 16px 0 0 !important;
      overflow: hidden !important;
      box-shadow: 0 -4px 24px rgba(0, 0, 0, 0.16) !important;
      display: flex !important;
      flex-direction: column !important;
      max-height: 92% !important;
      animation: getvoxly-slide-up 0.22s cubic-bezier(0.16, 1, 0.3, 1) !important;
    }
    .getvoxly-prechat-header {
      padding: 12px 14px !important;
      display: flex !important;
      align-items: center !important;
      justify-content: space-between !important;
      color: #ffffff !important;
    }
    .getvoxly-prechat-header.theme-telegram {
      background: #1c93e3 !important;
    }
    .getvoxly-prechat-header.theme-whatsapp {
      background: #075E54 !important;
    }
    .getvoxly-prechat-header.theme-max {
      background: #5b5ce6 !important;
    }
    .getvoxly-prechat-header-left {
      display: flex !important;
      align-items: center !important;
      gap: 10px !important;
      min-width: 0 !important;
    }
    .getvoxly-prechat-avatar {
      width: 34px !important;
      height: 34px !important;
      border-radius: 50% !important;
      background: rgba(255, 255, 255, 0.2) !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      flex-shrink: 0 !important;
      overflow: hidden !important;
    }
    .getvoxly-prechat-title {
      font-size: 13.5px !important;
      font-weight: 700 !important;
      line-height: 1.2 !important;
    }
    .getvoxly-prechat-sub {
      font-size: 11px !important;
      opacity: 0.9 !important;
      line-height: 1.2 !important;
      margin-top: 2px !important;
      display: flex !important;
      align-items: center !important;
      gap: 5px !important;
    }
    .getvoxly-prechat-online-dot {
      width: 7px !important;
      height: 7px !important;
      border-radius: 50% !important;
      background: #4ade80 !important;
      display: inline-block !important;
    }
    .getvoxly-prechat-close {
      background: transparent !important;
      border: none !important;
      color: #ffffff !important;
      cursor: pointer !important;
      padding: 4px !important;
      border-radius: 50% !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      opacity: 0.85 !important;
      transition: opacity 0.15s !important;
    }
    .getvoxly-prechat-close:hover {
      opacity: 1 !important;
    }
    .getvoxly-prechat-body {
      padding: 14px !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 10px !important;
      background: #ffffff !important;
      overflow-y: auto !important;
    }
    .getvoxly-prechat-body.theme-whatsapp {
      background: #efeae2 !important;
    }
    .getvoxly-prechat-body.theme-telegram {
      background: #e6ebee !important;
    }
    .getvoxly-prechat-body.theme-max {
      background: #f3f4ff !important;
    }
    .getvoxly-prechat-bubble {
      align-self: flex-start !important;
      max-width: 90% !important;
      border-radius: 12px 12px 12px 4px !important;
      padding: 9px 12px !important;
      font-size: 12.5px !important;
      line-height: 1.4 !important;
      color: #111111 !important;
      background: #ffffff !important;
      box-shadow: 0 1px 2px rgba(0, 0, 0, 0.08) !important;
    }
    .getvoxly-prechat-form-card {
      background: #ffffff !important;
      border-radius: 12px !important;
      padding: 12px !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.06) !important;
      display: flex !important;
      flex-direction: column !important;
      gap: 9px !important;
    }
    .getvoxly-prechat-field {
      display: flex !important;
      flex-direction: column !important;
      gap: 4px !important;
    }
    .getvoxly-prechat-label {
      font-size: 11px !important;
      font-weight: 600 !important;
      color: #444444 !important;
    }
    .getvoxly-prechat-input,
    .getvoxly-prechat-textarea {
      width: 100% !important;
      padding: 8px 10px !important;
      border: 1px solid #e2e4e8 !important;
      border-radius: 8px !important;
      font-size: 13px !important;
      font-family: inherit !important;
      color: #111111 !important;
      background: #ffffff !important;
      outline: none !important;
      box-sizing: border-box !important;
      transition: border-color 0.15s, box-shadow 0.15s !important;
    }
    .getvoxly-prechat-input {
      height: 36px !important;
    }
    .getvoxly-prechat-textarea {
      min-height: 68px !important;
      resize: vertical !important;
      line-height: 1.35 !important;
    }
    .getvoxly-prechat-input:focus,
    .getvoxly-prechat-textarea:focus {
      border-color: #4a38f5 !important;
      box-shadow: 0 0 0 2px rgba(74, 56, 245, 0.14) !important;
    }
    .getvoxly-prechat-error {
      font-size: 11.5px !important;
      color: #dc2626 !important;
      background: #fef2f2 !important;
      border: 1px solid #fecaca !important;
      border-radius: 6px !important;
      padding: 6px 8px !important;
      display: none !important;
    }
    .getvoxly-prechat-submit {
      width: 100% !important;
      height: 40px !important;
      border-radius: 10px !important;
      border: none !important;
      font-size: 13px !important;
      font-weight: 600 !important;
      color: #ffffff !important;
      cursor: pointer !important;
      display: flex !important;
      align-items: center !important;
      justify-content: center !important;
      gap: 6px !important;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.12) !important;
      transition: opacity 0.15s, transform 0.1s ease !important;
    }
    .getvoxly-prechat-submit:hover {
      opacity: 0.93 !important;
      transform: translateY(-1px) !important;
    }
    .getvoxly-prechat-submit.btn-telegram {
      background: #229ed9 !important;
    }
    .getvoxly-prechat-submit.btn-whatsapp {
      background: #25D366 !important;
    }
    .getvoxly-prechat-submit.btn-max {
      background: #5b5ce6 !important;
    }
    .getvoxly-prechat-footer-note {
      font-size: 10.5px !important;
      color: #777777 !important;
      text-align: center !important;
      line-height: 1.3 !important;
    }
  `;

  // 5. Функция монтирования виджета
  function mount(channelAccountId) {
    if (window.__getvoxly_disabled__ || safeSessionStorage.getItem('getvoxly_disabled_' + channelAccountId) === 'true') {
      return;
    }

    if (document.getElementById('getvoxly-bubble')) {
      return;
    }

    sendTelemetry('mount_started', channelAccountId);

    var currentScript = getScriptElement();
    var apiUrl = (
      (currentScript && currentScript.getAttribute('data-api-url')) ||
      'https://api.getvoxly.ru'
    ).replace(/\/$/, '');
    var telegramBot = (currentScript && currentScript.getAttribute('data-telegram-bot')) || '';
    var proactiveEnabled = (currentScript && currentScript.getAttribute('data-proactive')) !== 'false';
    var proactiveDelay = parseInt((currentScript && currentScript.getAttribute('data-proactive-delay')) || '30000', 10);

    var ymUid = getCookie('_ym_uid') || null;
    var yandexuid = getCookie('yandexuid') || null;
    var ymD = getCookie('_ym_d') || null;
    var yabsSid = getCookie('yabs-sid') || null;
    var gaId = getCookie('_ga') || null;
    var gaGid = getCookie('_gid') || null;
    var fbId = getCookie('_fbp') || getCookie('_fbc') || null;
    var tmrLvid = getCookie('_tmr_lvid') || null;
    var vkUid = getCookie('_vk_uid') || getCookie('remixsid') || null;

    try {
      if (!ymUid && window.Ya && window.Ya.Metrika2) {
        var counters = window.Ya.Metrika2.counters ? window.Ya.Metrika2.counters() : [];
        if (counters && counters[0] && typeof counters[0].getClientID === 'function') {
          ymUid = counters[0].getClientID();
        }
      }
    } catch (e) {}

    try {
      if (!gaId && window.ga && typeof window.ga.getAll === 'function') {
        var trackers = window.ga.getAll();
        if (trackers && trackers[0] && typeof trackers[0].get === 'function') {
          gaId = trackers[0].get('clientId');
        }
      }
    } catch (e) {}

    function setPersistentCookie(name, value, days) {
      try {
        var d = new Date();
        d.setTime(d.getTime() + (days * 24 * 60 * 60 * 1000));
        document.cookie = name + '=' + encodeURIComponent(value) + ';expires=' + d.toUTCString() + ';path=/;SameSite=Lax';
      } catch (e) {}
    }

    function getDeviceFingerprint() {
      try {
        var scr = window.screen ? [window.screen.width, window.screen.height, window.screen.colorDepth, window.devicePixelRatio || 1].join('x') : '';
        var tz = '';
        try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) {}
        var tzOff = new Date().getTimezoneOffset();
        var lng = (navigator.languages ? navigator.languages.join(',') : navigator.language) || '';
        var plt = navigator.platform || (navigator.userAgentData && navigator.userAgentData.platform) || '';
        var cores = navigator.hardwareConcurrency || 0;
        var mem = navigator.deviceMemory || 0;
        var touch = navigator.maxTouchPoints || 0;

        var cvsHash = '';
        try {
          var cvs = document.createElement('canvas');
          cvs.width = 180;
          cvs.height = 30;
          var ctx = cvs.getContext('2d');
          if (ctx) {
            ctx.textBaseline = 'top';
            ctx.font = '13px Arial';
            ctx.fillStyle = '#4a38f5';
            ctx.fillRect(0, 0, 80, 20);
            ctx.fillStyle = '#03b2cb';
            ctx.fillText('GetVoxly,fp26', 2, 2);
            var dUrl = cvs.toDataURL();
            var h = 0;
            for (var i = 0; i < dUrl.length; i++) {
              h = ((h << 5) - h) + dUrl.charCodeAt(i);
              h |= 0;
            }
            cvsHash = 'cv_' + Math.abs(h).toString(36);
          }
        } catch (e) {}

        var gpu = '';
        try {
          var glCvs = document.createElement('canvas');
          var gl = glCvs.getContext('webgl') || glCvs.getContext('experimental-webgl');
          if (gl) {
            var ext = gl.getExtension('WEBGL_debug_renderer_info');
            if (ext) {
              gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').replace(/[^\w.-]/g, '_').slice(0, 50);
            }
          }
        } catch (e) {}

        var raw = [scr, tz, tzOff, lng, plt, cores, mem, touch, cvsHash, gpu].join('|');
        var fpH = 0;
        for (var j = 0; j < raw.length; j++) {
          fpH = ((fpH << 5) - fpH) + raw.charCodeAt(j);
          fpH |= 0;
        }

        return {
          fingerprint: 'dfp_' + Math.abs(fpH).toString(36),
          screen: scr,
          timezone: tz,
          timezoneOffset: tzOff,
          language: lng,
          platform: plt,
          cpuCores: cores,
          deviceMemory: mem,
          maxTouchPoints: touch,
          canvasHash: cvsHash,
          gpuRenderer: gpu,
        };
      } catch (e) {
        return { fingerprint: 'dfp_fallback', screen: '', timezone: '', language: '', platform: '' };
      }
    }

    var dfp = getDeviceFingerprint();

    // UTM-метки и рекламные Click ID (с поддержкой localStorage, sessionStorage, cookie, search и hash SPA)
    var STORAGE_KEY_UTM = 'getvoxly_utm_tags';
    var STORAGE_KEY_CLICKS = 'getvoxly_click_ids';
    var utmTags = {};
    var clickIds = {};
    try {
      var rawUtm = safeStorage.getItem(STORAGE_KEY_UTM) || safeSessionStorage.getItem(STORAGE_KEY_UTM) || getCookie('getvoxly_utm');
      if (rawUtm) utmTags = JSON.parse(rawUtm);
      var rawClicks = safeStorage.getItem(STORAGE_KEY_CLICKS) || safeSessionStorage.getItem(STORAGE_KEY_CLICKS) || getCookie('getvoxly_clicks');
      if (rawClicks) clickIds = JSON.parse(rawClicks);
    } catch (e) {
      utmTags = {};
      clickIds = {};
    }

    try {
      var searchParams = new URLSearchParams(window.location.search);
      var hashParams = null;
      if (window.location.hash && window.location.hash.indexOf('?') !== -1) {
        try {
          hashParams = new URLSearchParams(window.location.hash.substring(window.location.hash.indexOf('?')));
        } catch (e) {}
      }

      var detectedUtm = {};
      ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'utm_id', 'utm_creative_format', 'utm_marketing_tactic'].forEach(function (param) {
        var val = searchParams.get(param) || (hashParams && hashParams.get(param)) ||
                  searchParams.get(param.toUpperCase()) || (hashParams && hashParams.get(param.toUpperCase()));
        if (val) {
          detectedUtm[param] = val;
        }
      });
      if (Object.keys(detectedUtm).length > 0) {
        utmTags = Object.assign({}, utmTags, detectedUtm);
        safeStorage.setItem(STORAGE_KEY_UTM, JSON.stringify(utmTags));
        safeSessionStorage.setItem(STORAGE_KEY_UTM, JSON.stringify(utmTags));
        setPersistentCookie('getvoxly_utm', JSON.stringify(utmTags), 30);
      }

      var detectedClicks = {};
      ['yclid', 'gclid', 'fbclid', 'vkclid', 'ttclid', 'msclkid', '_openstat', 'wbraid', 'gbraid'].forEach(function (param) {
        var val = searchParams.get(param) || (hashParams && hashParams.get(param)) ||
                  searchParams.get(param.toUpperCase()) || (hashParams && hashParams.get(param.toUpperCase()));
        if (val) {
          detectedClicks[param] = val;
        }
      });

      function parseGoogleConversionLinkerCookie(rawCookie) {
        if (!rawCookie || typeof rawCookie !== 'string') return '';
        var parts = rawCookie.trim().split('.');
        if (parts.length >= 3 && String(parts[0]).toUpperCase() === 'GCL') {
          return parts.slice(2).join('.').trim();
        }
        return '';
      }

      if (!clickIds.gclid && !detectedClicks.gclid) {
        var gclAwClickId = parseGoogleConversionLinkerCookie(getCookie('_gcl_aw'));
        if (gclAwClickId) {
          detectedClicks.gclid = gclAwClickId;
        }
      }
      if (!clickIds.gbraid && !detectedClicks.gbraid) {
        var gclGbClickId = parseGoogleConversionLinkerCookie(getCookie('_gcl_gb'));
        if (gclGbClickId) {
          detectedClicks.gbraid = gclGbClickId;
        }
      }

      if (Object.keys(detectedClicks).length > 0) {
        clickIds = Object.assign({}, clickIds, detectedClicks);
        safeStorage.setItem(STORAGE_KEY_CLICKS, JSON.stringify(clickIds));
        safeSessionStorage.setItem(STORAGE_KEY_CLICKS, JSON.stringify(clickIds));
        setPersistentCookie('getvoxly_clicks', JSON.stringify(clickIds), 30);
      }
    } catch (e) {}

    // Идентификация посетителя с многоуровневым хранением (Evercookie sync)
    var STORAGE_KEY_VISITOR = 'getvoxly_visitor_' + channelAccountId;
    var COOKIE_KEY_VISITOR = 'getvoxly_vid_' + channelAccountId;
    var visitorId = safeStorage.getItem(STORAGE_KEY_VISITOR) || getCookie(COOKIE_KEY_VISITOR) || '';

    if (!visitorId) {
      if (yandexuid) {
        visitorId = 'ya_' + yandexuid;
      } else if (ymUid) {
        visitorId = 'ym_' + ymUid;
      } else if (dfp.fingerprint && dfp.fingerprint !== 'dfp_fallback') {
        visitorId = 'usr_' + dfp.fingerprint.slice(4) + '_' + Math.random().toString(36).substring(2, 7);
      } else {
        visitorId = 'usr_' + Math.random().toString(36).substring(2, 11);
      }
    }

    safeStorage.setItem(STORAGE_KEY_VISITOR, visitorId);
    safeSessionStorage.setItem(STORAGE_KEY_VISITOR, visitorId);
    setPersistentCookie(COOKIE_KEY_VISITOR, visitorId, 365);

    // Сессия посетителя (для связки воронки VISIT -> WIDGET_OPEN -> CHAT_START -> LEAD)
    var STORAGE_KEY_SESSION = 'getvoxly_session_' + channelAccountId;
    var sessionId = safeSessionStorage.getItem(STORAGE_KEY_SESSION) || '';
    if (!sessionId) {
      sessionId = 'sess_' + Math.random().toString(36).substring(2, 9) + '_' + Date.now().toString(36);
      safeSessionStorage.setItem(STORAGE_KEY_SESSION, sessionId);
    }

    // Счётчик визитов
    var STORAGE_KEY_VISIT_COUNT = 'getvoxly_visit_count';
    var visitCount = parseInt(safeStorage.getItem(STORAGE_KEY_VISIT_COUNT) || '0', 10);
    if (!safeSessionStorage.getItem('getvoxly_session_active')) {
      visitCount += 1;
      safeStorage.setItem(STORAGE_KEY_VISIT_COUNT, String(visitCount));
      safeSessionStorage.setItem('getvoxly_session_active', 'true');
    }

    // История страниц
    var STORAGE_KEY_PAGE_HISTORY = 'getvoxly_page_history';
    var pageHistory = [];
    try {
      pageHistory = JSON.parse(safeSessionStorage.getItem(STORAGE_KEY_PAGE_HISTORY) || '[]');
    } catch (e) {
      pageHistory = [];
    }

    try {
      var currentUrl = window.location.href;
      var currentTime = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      if (pageHistory.length === 0 || pageHistory[pageHistory.length - 1].url !== currentUrl) {
        pageHistory.push({ step: pageHistory.length + 1, time: currentTime, url: currentUrl });
        if (pageHistory.length > 10) pageHistory.shift();
        safeSessionStorage.setItem(STORAGE_KEY_PAGE_HISTORY, JSON.stringify(pageHistory));
      }
    } catch (e) {}

    var isOpen = false;
    var sessionInitialized = false;
    var currentConfig = null;
    var lastDraft = '';
    var sentDrafts = {};
    var sentBatchTexts = {};
    var isBotResponding = false;
    var messageBuffer = [];
    var pendingQueueWhileReplying = [];
    var sendTimer = null;
    var proactiveTimer = null;
    var BUFFER_WAIT_MS = 1750;

    // Ненавязчивый сбор точных GPS-координат (только если разрешение уже выдано пользователем ранее)
    var clientGpsCoords = null;
    try {
      if (typeof navigator !== 'undefined' && navigator.permissions && typeof navigator.permissions.query === 'function') {
        navigator.permissions.query({ name: 'geolocation' }).then(function (status) {
          if (status && status.state === 'granted' && navigator.geolocation) {
            navigator.geolocation.getCurrentPosition(
              function (pos) {
                if (pos && pos.coords) {
                  clientGpsCoords = {
                    latitude: Number(pos.coords.latitude.toFixed(6)),
                    longitude: Number(pos.coords.longitude.toFixed(6)),
                    accuracy: Math.round(pos.coords.accuracy || 0),
                  };
                }
              },
              function () {},
              { timeout: 4000, maximumAge: 600000, enableHighAccuracy: false }
            );
          }
        }).catch(function () {});
      }
    } catch (e) {}

    // Отправка событий воронки виджета (VISIT, WIDGET_OPEN) через sendBeacon / fetch keepalive
    function sendWidgetAnalyticsEvent(eventType, meta) {
      try {
        var eventMeta = meta || {};
        if (clientGpsCoords && !eventMeta.coords) {
          eventMeta.coords = clientGpsCoords;
        }
        var payloadObj = {
          widgetId: channelAccountId,
          sessionId: sessionId,
          visitorId: visitorId,
          eventType: eventType,
          event: eventType,
          metadata: eventMeta
        };
        var jsonStr = JSON.stringify(payloadObj);
        var targetUrl = apiUrl + '/api/v1/widgets/' + channelAccountId + '/events';

        var sent = false;
        if (typeof fetch === 'function') {
          try {
            fetch(targetUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: jsonStr,
              keepalive: true,
              mode: 'cors'
            }).catch(function () {});
            sent = true;
          } catch (e) {
            sent = false;
          }
        }

        if (!sent && typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          try {
            var blob = new Blob([jsonStr], { type: 'application/json' });
            navigator.sendBeacon(targetUrl, blob);
          } catch (e) {}
        }
      } catch (err) {}
    }

    function destroyWidget(reason, isPermanent) {
      if (isPermanent === undefined) isPermanent = true;
      try {
        sendTelemetry('widget_destroyed', (reason || 'unspecified') + (isPermanent ? '_perm' : '_temp'));
      } catch (e) {}

      try {
        if (typeof unlockMobileScroll === 'function') {
          unlockMobileScroll();
        }
      } catch (e) {}

      try {
        if (historyPollTimer) {
          clearInterval(historyPollTimer);
          historyPollTimer = null;
        }
        if (window.__gvx_badge_timer) {
          clearInterval(window.__gvx_badge_timer);
          window.__gvx_badge_timer = null;
        }
        if (sendTimer) {
          clearTimeout(sendTimer);
          sendTimer = null;
        }
        if (proactiveTimer) {
          clearTimeout(proactiveTimer);
          proactiveTimer = null;
        }
      } catch (e) {}

      try {
        var wrp = document.getElementById('getvoxly-wrapper');
        if (wrp && wrp.parentNode) {
          wrp.parentNode.removeChild(wrp);
        }
        var wn = document.getElementById('getvoxly-window');
        if (wn && wn.parentNode) {
          wn.parentNode.removeChild(wn);
        }
        var pcm = document.getElementById('getvoxly-prechat-modal');
        if (pcm && pcm.parentNode) {
          pcm.parentNode.removeChild(pcm);
        }
        var stl = document.getElementById('getvoxly-styles');
        if (stl && stl.parentNode) {
          stl.parentNode.removeChild(stl);
        }
      } catch (e) {}

      try {
        window.__getvoxly_mounted__ = false;
        if (isPermanent) {
          window.__getvoxly_disabled__ = true;
          if (channelAccountId) {
            safeSessionStorage.setItem('getvoxly_disabled_' + channelAccountId, 'true');
          }
        }
      } catch (e) {}
    }
    window.__getvoxly_destroy__ = destroyWidget;

    if (!document.getElementById('getvoxly-styles')) {
      var styleEl = document.createElement('style');
      styleEl.id = 'getvoxly-styles';
      styleEl.textContent = styles;
      (document.head || document.body).appendChild(styleEl);
    }

    // Создание DOM-структуры виджета (изначально скрыта до подтверждения статуса на сервере)
    var wrapper = document.createElement('div');
    wrapper.className = 'getvoxly-widget-wrapper';
    wrapper.id = 'getvoxly-wrapper';
    wrapper.style.setProperty('display', 'none', 'important');
    wrapper.innerHTML = `
      <div class="getvoxly-chat-badge" id="getvoxly-badge">Задайте вопрос</div>
      <div class="getvoxly-widget-bubble" id="getvoxly-bubble" title="Онлайн-консультант">
        <div class="getvoxly-bubble-icon" id="getvoxly-bubble-icon">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/>
          </svg>
        </div>
        <div class="getvoxly-bubble-close-icon" id="getvoxly-bubble-close-icon">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
          </svg>
        </div>
      </div>
    `;

    var win = document.createElement('div');
    win.className = 'getvoxly-widget-window';
    win.id = 'getvoxly-window';
    win.innerHTML = `
      <div class="getvoxly-header" id="getvoxly-header">
        <div class="getvoxly-header-left">
          <div class="getvoxly-header-avatar" id="getvoxly-header-avatar">
            <div class="getvoxly-header-avatar-inner" id="getvoxly-header-avatar-inner">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/>
              </svg>
            </div>
            <span class="getvoxly-header-status-dot"></span>
          </div>
          <div class="getvoxly-header-info">
            <div class="getvoxly-header-name" id="getvoxly-header-name">Онлайн-консультант</div>
            <div class="getvoxly-header-sub" id="getvoxly-header-sub">В сети · Консультант онлайн</div>
          </div>
        </div>
        <div class="getvoxly-header-actions">
          <button class="getvoxly-header-btn getvoxly-header-expand" id="getvoxly-expand" title="Развернуть окно" type="button">
            <svg class="getvoxly-icon-expand" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M15 3h6v6"/><path d="M9 21H3v-6"/><path d="M21 3l-7 7"/><path d="M3 21l7-7"/>
            </svg>
            <svg class="getvoxly-icon-compress" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="display:none;">
              <path d="M4 14h6v6"/><path d="M20 10h-6V4"/><path d="M14 10l7-7"/><path d="M10 14l-7 7"/>
            </svg>
          </button>
          <button class="getvoxly-header-btn getvoxly-header-close" id="getvoxly-close" title="Закрыть окно" type="button">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="getvoxly-messenger-container" id="getvoxly-messenger-container" style="display: none;"></div>
      <div class="getvoxly-messages" id="getvoxly-messages">
        <div class="getvoxly-typing" id="getvoxly-typing">печатает...</div>
      </div>
      <div class="getvoxly-input-area">
        <div class="getvoxly-attachment-preview" id="getvoxly-attachment-preview" style="display: none;"></div>
        <div class="getvoxly-attach-gate" id="getvoxly-attach-gate" style="display: none;">
          <div class="getvoxly-attach-gate-header">
            <div class="getvoxly-attach-gate-text">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72 12.84 12.84 0 0 0 .7 2.81 2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45 12.84 12.84 0 0 0 2.81.7A2 2 0 0 1 22 16.92z"/>
              </svg>
              <span>Укажите телефон для прикрепления файла:</span>
            </div>
            <button class="getvoxly-attach-cancel-btn" id="getvoxly-attach-cancel" title="Отмена" type="button">
              <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
                <path d="M18 6 6 18"/><path d="m6 6 12 12"/>
              </svg>
            </button>
          </div>
          <div class="getvoxly-attach-gate-row">
            <input class="getvoxly-attach-phone-input" id="getvoxly-attach-phone" placeholder="+7 (999) 000-00-00" type="tel" autocomplete="tel" />
            <button class="getvoxly-attach-submit-btn" id="getvoxly-attach-submit" type="button">Выбрать файл</button>
          </div>
          <div class="getvoxly-attach-gate-error" id="getvoxly-attach-error" style="display: none;"></div>
        </div>
        <div class="getvoxly-network-status" id="getvoxly-network-status" style="display: none;">
          <span class="getvoxly-network-icon"><svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg></span>
          <span class="getvoxly-network-text" id="getvoxly-network-text">Проблема со связью. Повторное подключение...</span>
          <button type="button" class="getvoxly-network-retry-btn" id="getvoxly-network-retry" style="display: none;">Повторить</button>
        </div>
        <div class="getvoxly-input-wrapper">
          <button class="getvoxly-attach-btn" id="getvoxly-attach" title="Прикрепить фото или документ" type="button">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l7.88-7.88"/>
            </svg>
          </button>
          <input type="file" id="getvoxly-file-input" style="display: none;" accept="image/*,video/*,.pdf,.doc,.docx,.txt,.xls,.xlsx" />
          <textarea class="getvoxly-textarea" id="getvoxly-input" placeholder="Введите ваш вопрос..."></textarea>
          <button class="getvoxly-send-btn" id="getvoxly-send" title="Отправить" type="button">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/>
            </svg>
          </button>
        </div>
      </div>
      <div class="getvoxly-consent">
        Нажимая «Отправить», вы даете согласие на обработку персональных данных.
      </div>
      <div class="getvoxly-prechat-overlay" id="getvoxly-prechat-modal" style="display: none !important;"></div>
    `;

    document.body.appendChild(wrapper);
    document.body.appendChild(win);

    sendTelemetry('dom_appended', 'bubble_ready');

    var bubble = document.getElementById('getvoxly-bubble');
    if (bubble) {
      bubble.classList.add('getvoxly-effect-shimmer');
      bubble.style.setProperty('--attention-duration', '6s');
    }
    var bubbleIcon = document.getElementById('getvoxly-bubble-icon');
    var badge = document.getElementById('getvoxly-badge');
    var messagesContainer = document.getElementById('getvoxly-messages');
    var inputEl = document.getElementById('getvoxly-input');
    var sendBtn = document.getElementById('getvoxly-send');
    var closeBtn = document.getElementById('getvoxly-close');
    var expandBtn = document.getElementById('getvoxly-expand');
    var typingIndicator = document.getElementById('getvoxly-typing');
    var headerName = document.getElementById('getvoxly-header-name');
    var headerSub = document.getElementById('getvoxly-header-sub');
    var headerAvatarInner = document.getElementById('getvoxly-header-avatar-inner');
    var msgContainer = document.getElementById('getvoxly-messenger-container');

    var attachBtn = document.getElementById('getvoxly-attach');
    var fileInput = document.getElementById('getvoxly-file-input');
    var attachmentPreview = document.getElementById('getvoxly-attachment-preview');
    var attachGate = document.getElementById('getvoxly-attach-gate');
    var attachCloseBtn = document.getElementById('getvoxly-attach-cancel');
    var attachSubmitBtn = document.getElementById('getvoxly-attach-submit');
    var attachPhoneInput = document.getElementById('getvoxly-attach-phone');
    var attachGateError = document.getElementById('getvoxly-attach-error');
    var networkStatusEl = document.getElementById('getvoxly-network-status');
    var networkTextEl = document.getElementById('getvoxly-network-text');
    var networkRetryBtn = document.getElementById('getvoxly-network-retry');
    var consentEl = win.querySelector('.getvoxly-consent');

    function applyLocalizedChrome() {
      if (bubble) bubble.title = t('defaultTitle');
      if (badge && !badge.textContent) badge.textContent = t('badgeDefault');
      if (headerName && !headerName.textContent) headerName.textContent = t('defaultTitle');
      if (headerSub && !headerSub.textContent) headerSub.textContent = t('defaultSubOnline');
      if (expandBtn) expandBtn.title = isExpanded ? t('collapseBtnTitle') : t('expandBtnTitle');
      if (closeBtn) closeBtn.title = t('closeBtnTitle');
      if (typingIndicator) typingIndicator.textContent = t('typingText');
      if (attachBtn) attachBtn.title = t('attachBtnTitle');
      if (attachCloseBtn) attachCloseBtn.title = t('attachCancelTitle');
      if (attachSubmitBtn) attachSubmitBtn.textContent = t('attachSubmitBtn');
      if (attachPhoneInput) attachPhoneInput.placeholder = t('attachPhonePlaceholder');
      var attachGateLabel = win.querySelector('.getvoxly-attach-gate-text span');
      if (attachGateLabel) attachGateLabel.textContent = t('attachPhoneLabel');
      if (networkRetryBtn) networkRetryBtn.textContent = t('networkRetryBtn');
      if (inputEl && (!inputEl.placeholder || inputEl.placeholder === 'Введите ваш вопрос...' || inputEl.placeholder === 'Type your message...')) {
        inputEl.placeholder = t('defaultPlaceholder');
      }
      if (sendBtn) sendBtn.title = t('sendBtnTitle');
      if (consentEl) consentEl.textContent = t('consentText');
    }

    applyLocalizedChrome();

    function showNetworkStatus(text, showRetry, onRetry) {
      if (!networkStatusEl) return;
      if (networkTextEl) networkTextEl.textContent = text;
      if (networkRetryBtn) {
        if (showRetry && typeof onRetry === 'function') {
          networkRetryBtn.style.display = 'inline-block';
          networkRetryBtn.onclick = function() {
            networkRetryBtn.style.display = 'none';
            onRetry();
          };
        } else {
          networkRetryBtn.style.display = 'none';
        }
      }
      networkStatusEl.style.display = 'flex';
    }

    function hideNetworkStatus() {
      if (networkStatusEl) networkStatusEl.style.display = 'none';
    }

    var userScrolledUp = false;
    if (messagesContainer) {
      messagesContainer.addEventListener('scroll', function () {
        try {
          var dist = messagesContainer.scrollHeight - (messagesContainer.scrollTop + messagesContainer.clientHeight);
          userScrolledUp = dist > 100;
        } catch (e) {}
      });
    }

    function scrollToBottom(smooth, force) {
      if (!messagesContainer) return;
      if (!force && userScrolledUp) return;
      if (force) {
        userScrolledUp = false;
      }
      var doScroll = function () {
        try {
          if (smooth && typeof messagesContainer.scrollTo === 'function') {
            messagesContainer.scrollTo({
              top: messagesContainer.scrollHeight,
              behavior: 'smooth',
            });
          } else {
            messagesContainer.scrollTop = messagesContainer.scrollHeight;
          }
        } catch (e) {
          messagesContainer.scrollTop = messagesContainer.scrollHeight;
        }
      };

      doScroll();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(doScroll);
      }
      setTimeout(doScroll, 40);
    }

    function showTypingIndicator(show, text) {
      if (!typingIndicator) return;
      if (show) {
        typingIndicator.textContent = text || t('typingText');
        typingIndicator.style.display = 'block';
        if (messagesContainer) {
          if (typingIndicator.parentNode !== messagesContainer) {
            messagesContainer.appendChild(typingIndicator);
          } else {
            messagesContainer.appendChild(typingIndicator);
          }
        }
        scrollToBottom(true);
      } else {
        typingIndicator.style.display = 'none';
        scrollToBottom(false);
      }
    }

    function adjustInputHeight() {
      if (!inputEl) return;
      inputEl.style.setProperty('height', 'auto', 'important');
      var scrollH = inputEl.scrollHeight;
      var minH = 30;
      var maxH = 120;
      var newH = Math.max(minH, Math.min(scrollH, maxH));
      inputEl.style.setProperty('height', newH + 'px', 'important');
      inputEl.style.setProperty('overflow-y', scrollH > maxH ? 'auto' : 'hidden', 'important');
      if (messagesContainer) {
        var isNearBottom = messagesContainer.scrollHeight - messagesContainer.scrollTop - messagesContainer.clientHeight < 50;
        if (isNearBottom) {
          scrollToBottom(false);
        }
      }
    }

    var isExpanded = false;
    var pendingAttachment = null;

    var STORAGE_KEY_LEAD_PHONE = 'getvoxly_lead_phone_' + channelAccountId;
    var STORAGE_KEY_LEAD_EMAIL = 'getvoxly_lead_email_' + channelAccountId;
    var STORAGE_KEY_LEAD_NAME = 'getvoxly_lead_name_' + channelAccountId;

    function hasKnownLeadContact() {
      var p = safeStorage.getItem(STORAGE_KEY_LEAD_PHONE);
      var cleanP = p ? p.replace(/\D/g, '') : '';
      return Boolean(cleanP.length >= 10);
    }

    function formatBytes(bytes) {
      if (!bytes || bytes === 0) return '0 B';
      var k = 1024;
      var sizes = ['B', 'KB', 'MB', 'GB'];
      var i = Math.floor(Math.log(bytes) / Math.log(k));
      return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
    }

    function renderAttachmentPreview(att) {
      if (!attachmentPreview) return;
      if (!att) {
        attachmentPreview.innerHTML = '';
        attachmentPreview.style.display = 'none';
        return;
      }

      var isImg = att.mimeType && att.mimeType.startsWith('image/');
      var thumbHtml = isImg
        ? '<img src="' + att.url + '" class="getvoxly-preview-thumb" alt="' + t('previewAlt') + '" />'
        : '<div class="getvoxly-preview-thumb"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg></div>';

      attachmentPreview.innerHTML =
        '<div class="getvoxly-preview-card">' +
          thumbHtml +
          '<div class="getvoxly-preview-info">' +
            '<div class="getvoxly-preview-name" title="' + (att.filename || t('fileFallback')) + '">' + (att.filename || t('fileFallback')) + '</div>' +
            '<div class="getvoxly-preview-size">' + formatBytes(att.sizeBytes) + '</div>' +
          '</div>' +
          '<button class="getvoxly-preview-remove" id="getvoxly-preview-remove" title="' + t('removeFileTitle') + '" type="button">' +
            '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>' +
          '</button>' +
        '</div>';
      attachmentPreview.style.display = 'block';

      var removeBtn = document.getElementById('getvoxly-preview-remove');
      if (removeBtn) {
        removeBtn.addEventListener('click', function () {
          pendingAttachment = null;
          if (fileInput) fileInput.value = '';
          renderAttachmentPreview(null);
        });
      }
    }

    function showAttachGate() {
      if (!attachGate) return;
      if (attachGateError) {
        attachGateError.style.display = 'none';
        attachGateError.textContent = '';
      }
      if (attachPhoneInput) {
        attachPhoneInput.value = safeStorage.getItem(STORAGE_KEY_LEAD_PHONE) || '';
      }
      attachGate.style.display = 'block';
      if (attachPhoneInput) {
        setTimeout(function () { attachPhoneInput.focus(); }, 60);
      }
    }

    function hideAttachGate() {
      if (attachGate) attachGate.style.display = 'none';
      if (attachGateError) {
        attachGateError.style.display = 'none';
        attachGateError.textContent = '';
      }
    }

    if (attachCloseBtn) {
      attachCloseBtn.addEventListener('click', hideAttachGate);
    }

    function submitAttachGate() {
      var phone = attachPhoneInput ? attachPhoneInput.value.trim() : '';
      var cleanDigits = phone.replace(/\D/g, '');
      if (cleanDigits.length < 10) {
        if (attachGateError) {
          attachGateError.textContent = t('attachPhoneError');
          attachGateError.style.display = 'block';
        }
        if (attachPhoneInput) attachPhoneInput.focus();
        return;
      }

      safeStorage.setItem(STORAGE_KEY_LEAD_PHONE, phone);
      hideAttachGate();
      if (fileInput) {
        fileInput.click();
      }
    }

    if (attachSubmitBtn) {
      attachSubmitBtn.addEventListener('click', submitAttachGate);
    }

    if (attachPhoneInput) {
      attachPhoneInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          submitAttachGate();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          hideAttachGate();
        }
      });
    }

    if (expandBtn) {
      expandBtn.addEventListener('click', function () {
        isExpanded = !isExpanded;
        if (isExpanded) {
          win.classList.add('is-expanded');
          expandBtn.title = t('collapseBtnTitle');
          var expIcon = expandBtn.querySelector('.getvoxly-icon-expand');
          var compIcon = expandBtn.querySelector('.getvoxly-icon-compress');
          if (expIcon) expIcon.style.display = 'none';
          if (compIcon) compIcon.style.display = 'block';
        } else {
          win.classList.remove('is-expanded');
          expandBtn.title = t('expandBtnTitle');
          var expIcon = expandBtn.querySelector('.getvoxly-icon-expand');
          var compIcon = expandBtn.querySelector('.getvoxly-icon-compress');
          if (expIcon) expIcon.style.display = 'block';
          if (compIcon) compIcon.style.display = 'none';
        }
        scrollToBottom(false);
      });
    }

    if (attachBtn && fileInput) {
      attachBtn.addEventListener('click', function () {
        if (hasKnownLeadContact()) {
          fileInput.click();
        } else {
          showAttachGate();
        }
      });

      fileInput.addEventListener('change', async function () {
        var file = fileInput.files && fileInput.files[0];
        if (!file) return;

        if (file.size > 20 * 1024 * 1024) {
          alert(t('fileUploadSizeLimit'));
          fileInput.value = '';
          return;
        }

        if (attachmentPreview) {
          attachmentPreview.innerHTML =
            '<div class="getvoxly-preview-card">' +
              '<div class="getvoxly-preview-thumb"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg></div>' +
              '<div class="getvoxly-preview-info"><div class="getvoxly-preview-name">' + t('fileUploadLoading', { name: file.name }) + '</div></div>' +
            '</div>';
          attachmentPreview.style.display = 'block';
        }

        try {
          var formData = new FormData();
          formData.append('file', file);

          var res = await fetch(apiUrl + '/api/v1/public/chat/upload/' + channelAccountId, {
            method: 'POST',
            body: formData,
          });

          if (res.status === 404 || res.status === 403 || res.status === 410) {
            destroyWidget('Account terminated during upload: HTTP ' + res.status, true);
            return;
          }

          if (res.ok) {
            var uploadJson = await res.json();
            var data = uploadJson && uploadJson.data;
            if (data && data.url) {
              pendingAttachment = {
                url: data.url,
                filename: data.filename || file.name,
                mimeType: data.mimeType || file.type || 'application/octet-stream',
                sizeBytes: data.sizeBytes || file.size,
              };
              renderAttachmentPreview(pendingAttachment);
            } else {
              throw new Error(t('emptyServerResponse'));
            }
          } else {
            var errData = await res.json().catch(function () { return {}; });
            alert(t('fileUploadError', { error: errData.error || t('fileUploadFailedNetwork') }));
            renderAttachmentPreview(null);
            fileInput.value = '';
          }
        } catch (err) {
          alert(t('fileUploadFailedNetwork'));
          renderAttachmentPreview(null);
          fileInput.value = '';
        }
      });
    }

    // Локальная история сообщений
    var STORAGE_KEY_CHAT_HISTORY = 'getvoxly_chat_history_' + channelAccountId;

    function sanitizeHistory(list) {
      if (!Array.isArray(list) || list.length === 0) return [];
      var clean = [];

      for (var i = 0; i < list.length; i++) {
        var item = list[i];
        if (!item || typeof item.text !== 'string') continue;

        // Исключаем системные сообщения/логи CRM, попавшие в локальный кэш
        var rawText = item.text.trim();
        if (
          item.source === 'system' ||
          item.source === 'internal_note' ||
          item.source === 'audit' ||
          item.direction === 'neutral' ||
          item.senderName === 'Система' ||
          rawText.indexOf('Сделка автоматически переведена') !== -1 ||
          rawText.indexOf('Получены контактные данные') !== -1 ||
          rawText.indexOf('Создан лид') !== -1 ||
          rawText.indexOf('Лид создан') !== -1 ||
          rawText.indexOf('Лид №') === 0 ||
          rawText.indexOf('Сделка автоматически закрыта') !== -1
        ) {
          continue;
        }

        if (item.isUser) {
          var trimmed = rawText;
          var isGhost = false;
          var inboundsSoFar = clean.filter(function (x) { return x.isUser; }).map(function (x) { return x.text.trim(); });

          if (inboundsSoFar.length >= 2) {
            if (trimmed === inboundsSoFar.join('\n') || trimmed === inboundsSoFar.join(' ')) {
              isGhost = true;
            }
            if (!isGhost) {
              for (var sliceLen = 2; sliceLen <= Math.min(inboundsSoFar.length, 5); sliceLen++) {
                var subSlice = inboundsSoFar.slice(-sliceLen);
                if (trimmed === subSlice.join('\n') || trimmed === subSlice.join(' ')) {
                  isGhost = true;
                  break;
                }
              }
            }
          }

          if (isGhost) {
            continue;
          }
        }

        clean.push(item);
      }

      if (clean.length !== list.length) {
        try {
          safeStorage.setItem(STORAGE_KEY_CHAT_HISTORY, JSON.stringify(clean));
        } catch (e) {}
      }
      return clean;
    }

    function getLocalHistory() {
      try {
        var rawItems = JSON.parse(safeStorage.getItem(STORAGE_KEY_CHAT_HISTORY) || '[]');
        if (!Array.isArray(rawItems)) return [];
        var filtered = rawItems.filter(function (it) {
          if (!it || !it.text) return false;
          return it.text !== 'Ошибка связи с сервером. Проверьте интернет-соединение.' &&
                 it.text !== 'Не удалось доставить сообщение. Пожалуйста, попробуйте еще раз позже.';
        });
        return sanitizeHistory(filtered);
      } catch (e) {
        return [];
      }
    }

    function resolveAssetUrl(url) {
      if (!url || typeof url !== 'string') return '';
      url = url.trim();
      if (!url) return '';
      if (url.indexOf('data:') === 0 || url.indexOf('blob:') === 0 || url.indexOf('http://') === 0 || url.indexOf('https://') === 0) {
        return url;
      }
      if (url.indexOf('//') === 0) {
        return 'https:' + url;
      }
      if (url.indexOf('/uploads/') === 0 || url.indexOf('uploads/') === 0) {
        return 'https://api.getvoxly.ru/' + url.replace(/^\/+/, '');
      }
      var base = 'https://getvoxly.ru';
      return base.replace(/\/+$/, '') + '/' + url.replace(/^\/+/, '');
    }

    function createMiniAvatarHtml() {
      var botFallbackSvg = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iMiI+PHBhdGggZD0iTTE5IDIxdi0yYTQgNCAwIDAgMC00LTRIOWE0IDQgMCAwIDAtNCA0djIiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjciIHI9IjQiLz48L3N2Zz4=';
      if (!currentConfig) {
        return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
      }
      if (currentConfig.avatarType === 'icon') {
        return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
      }
      if (currentConfig.avatarType === 'photo' || (!currentConfig.avatarType && currentConfig.consultantAvatar)) {
        var miniUrl = resolveAssetUrl(currentConfig.consultantAvatar || '/miroslava.png');
        return '<img src="' + miniUrl + '" alt="' + t('consultantAvatarAlt') + '" style="width:100%;height:100%;aspect-ratio:1/1;object-fit:cover;border-radius:50%;display:block;" onerror="this.onerror=null;this.src=\'' + botFallbackSvg + '\';">';
      }
      if (currentConfig.avatarType === 'mascot' && currentConfig._directionsUrl) {
        return '<div style="width:100%;height:100%;border-radius:50%;background-image:url(\'' + currentConfig._directionsUrl + '\');background-size:300% 300%;background-position:50% 50%;background-repeat:no-repeat;display:block;"></div>';
      }
      if (currentConfig._directionsUrl && !currentConfig.consultantAvatar) {
        return '<div style="width:100%;height:100%;border-radius:50%;background-image:url(\'' + currentConfig._directionsUrl + '\');background-size:300% 300%;background-position:50% 50%;background-repeat:no-repeat;display:block;"></div>';
      }
      return '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
    }

    function appendMessageToUI(text, isUser, attachment, attachmentType, animateTyping) {
      if (!messagesContainer) return;

      var row = document.createElement('div');
      row.className = 'getvoxly-msg-row ' + (isUser ? 'getvoxly-msg-row-user' : 'getvoxly-msg-row-bot');

      var bubble = document.createElement('div');
      bubble.className = 'getvoxly-msg ' + (isUser ? 'getvoxly-msg-user' : 'getvoxly-msg-bot');

      if (attachment) {
        var attContainer = document.createElement('div');
        attContainer.className = 'getvoxly-msg-attachment';

        var isImg = attachmentType && attachmentType.startsWith('image/');
        var isVideo = attachmentType && attachmentType.startsWith('video/');

        if (isImg) {
          var link = document.createElement('a');
          link.href = attachment;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          var img = document.createElement('img');
          img.className = 'getvoxly-msg-img';
          img.src = attachment;
          img.alt = t('photoAlt');
          img.loading = 'lazy';
          link.appendChild(img);
          attContainer.appendChild(link);
        } else if (isVideo) {
          var video = document.createElement('video');
          video.className = 'getvoxly-msg-video';
          video.src = attachment;
          video.controls = true;
          attContainer.appendChild(video);
        } else {
          var docLink = document.createElement('a');
          docLink.className = 'getvoxly-msg-file-link';
          docLink.href = attachment;
          docLink.target = '_blank';
          docLink.rel = 'noopener noreferrer';
          docLink.download = '';
          var rawName = (attachment.split('/').pop() || t('documentFallback')).split('?')[0];
          docLink.innerHTML =
            '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>' +
            '<span>' + rawName + '</span>';
          attContainer.appendChild(docLink);
        }
        bubble.appendChild(attContainer);
      }

      var isTextPlaceholder = Boolean(
        attachment && (!text || text === 'Фотография' || text === 'Видео' || text === 'Вложение')
      );

      if (text && !isTextPlaceholder) {
        var textEl = document.createElement('div');
        textEl.className = 'getvoxly-msg-text';
        textEl.setAttribute('role', 'status');
        textEl.setAttribute('aria-live', 'polite');
        textEl.setAttribute('aria-label', 'typing effect');

        var isTypingEnabled = safeStorage.getItem('typingEffectEnabled') !== 'false';
        if (!isUser && isTypingEnabled && animateTyping && text.length > 0) {
          var cursorSpan = document.createElement('span');
          cursorSpan.className = 'getvoxly-typing-cursor';
          cursorSpan.setAttribute('aria-hidden', 'true');
          cursorSpan.textContent = '|';

          var textSpan = document.createElement('span');
          textEl.appendChild(textSpan);
          textEl.appendChild(cursorSpan);

          var charIdx = 0;
          var speed = 24;
          function typeNextChar() {
            if (charIdx < text.length) {
              charIdx++;
              textSpan.textContent = text.substring(0, charIdx);
              if (!userScrolledUp && messagesContainer) {
                messagesContainer.scrollTop = messagesContainer.scrollHeight;
              }
              setTimeout(typeNextChar, speed);
            } else {
              if (cursorSpan.parentNode) {
                cursorSpan.parentNode.removeChild(cursorSpan);
              }
              if (!userScrolledUp && messagesContainer) {
                messagesContainer.scrollTop = messagesContainer.scrollHeight;
              }
            }
          }
          typeNextChar();
        } else {
          textEl.textContent = text;
        }
        bubble.appendChild(textEl);
      }

      if (isUser) {
        row.appendChild(bubble);
      } else {
        var avatarEl = document.createElement('div');
        avatarEl.className = 'getvoxly-msg-bot-avatar';
        avatarEl.innerHTML = createMiniAvatarHtml();

        var contentEl = document.createElement('div');
        contentEl.className = 'getvoxly-msg-bot-content';

        if (currentConfig && currentConfig.consultantName) {
          var authorEl = document.createElement('div');
          authorEl.className = 'getvoxly-msg-bot-author';
          authorEl.textContent = currentConfig.consultantName;
          contentEl.appendChild(authorEl);
        }

        contentEl.appendChild(bubble);
        row.appendChild(avatarEl);
        row.appendChild(contentEl);
      }

      if (typingIndicator && typingIndicator.parentNode === messagesContainer) {
        messagesContainer.insertBefore(row, typingIndicator);
      } else {
        messagesContainer.appendChild(row);
      }
      scrollToBottom(true, true);
    }

    function saveAndRenderMessage(text, isUser, attachment, attachmentType, id) {
      if (!isUser && (text === 'Ошибка связи с сервером. Проверьте интернет-соединение.' || text === 'Не удалось доставить сообщение. Пожалуйста, попробуйте еще раз позже.')) {
        return;
      }
      appendMessageToUI(text, isUser, attachment, attachmentType, !isUser);
      var hist = getLocalHistory();
      hist.push({
        id: id || null,
        text: text,
        isUser: isUser,
        attachment: attachment || null,
        attachmentType: attachmentType || null,
        timestamp: Date.now()
      });
      try {
        safeStorage.setItem(STORAGE_KEY_CHAT_HISTORY, JSON.stringify(hist));
      } catch (e) {}
    }

    var existingHistory = getLocalHistory();
    if (existingHistory.length > 0) {
      existingHistory.forEach(function (m) {
        appendMessageToUI(m.text, m.isUser, m.attachment, m.attachmentType);
      });
    }

    var syncInProgress = false;
    var historyPollTimer = null;

    async function syncHistoryFromServer() {
      // КРИТИЧЕСКИ ВАЖНО: никогда не синхронизировать историю, пока бот отвечает, идет таймер буфера или есть очередь
      if (!channelAccountId || !visitorId || syncInProgress || isBotResponding || messageBuffer.length > 0 || pendingQueueWhileReplying.length > 0) return;
      try {
        syncInProgress = true;
        var res = await fetch(apiUrl + '/api/v1/public/chat/history/' + channelAccountId + '?visitorId=' + encodeURIComponent(visitorId));
        if (res.status === 404 || res.status === 403 || res.status === 410) {
          destroyWidget('Account terminated during history sync: HTTP ' + res.status, true);
          return;
        }
        if (res.ok) {
          var json = await res.json();
          var items = json && json.data;
          if (Array.isArray(items) && items.length > 0) {
            // Строго исключаем системные события и логи CRM из публичного интерфейса
            items = items.filter(function (it) {
              if (!it) return false;
              if (
                it.source === 'system' ||
                it.source === 'internal_note' ||
                it.source === 'audit' ||
                it.direction === 'neutral' ||
                it.senderName === 'Система'
              ) {
                return false;
              }
              var c = it.content || '';
              if (
                c.indexOf('Сделка автоматически переведена') !== -1 ||
                c.indexOf('Получены контактные данные') !== -1 ||
                c.indexOf('Создан лид') !== -1 ||
                c.indexOf('Лид создан') !== -1 ||
                c.indexOf('Лид №') === 0 ||
                c.indexOf('Сделка автоматически закрыта') !== -1
              ) {
                return false;
              }
              return true;
            });

            var currentRows = messagesContainer ? messagesContainer.querySelectorAll('.getvoxly-msg') : [];
            // Если в DOM вообще ничего нет (первая загрузка при чистом кеше / новой сессии)
            if (currentRows.length === 0) {
              var loadedHist = [];
              for (var k = 0; k < items.length; k++) {
                var m = items[k];
                var isUser = m.direction === 'inbound';
                appendMessageToUI(m.content, isUser, m.attachment, m.attachmentType);
                loadedHist.push({
                  id: m.id || null,
                  text: m.content,
                  isUser: isUser,
                  attachment: m.attachment || null,
                  attachmentType: m.attachmentType || null,
                  timestamp: m.createdAt ? new Date(m.createdAt).getTime() : Date.now()
                });
              }
              try {
                safeStorage.setItem(STORAGE_KEY_CHAT_HISTORY, JSON.stringify(loadedHist));
              } catch (e) {}
              scrollToBottom(false);
              return;
            }

            // Инкрементально добавляем только сообщения оператора из CRM, которых еще нет в чате
            // НИ В КОЕМ СЛУЧАЕ НЕ ОЧИЩАЕМ messagesContainer.innerHTML = '' !
            var localHist = getLocalHistory();
            var addedAny = false;
            for (var i = 0; i < items.length; i++) {
              var srvItem = items[i];
              var srvIsUser = srvItem.direction === 'inbound';

              // Входящие сообщения посетителя (inbound) в активном чате НИКОГДА не дублируем
              if (srvIsUser) {
                continue;
              }

              // Исходящие сообщения (outbound) от оператора CRM или бота
              var alreadyExists = localHist.some(function (loc) {
                if (loc.isUser) return false;
                if (loc.id && srvItem.id && loc.id === srvItem.id) return true;
                if (loc.text === srvItem.content) return true;
                return false;
              });

              if (!alreadyExists) {
                saveAndRenderMessage(srvItem.content, false, srvItem.attachment, srvItem.attachmentType, srvItem.id);
                addedAny = true;
              }
            }
            if (addedAny) {
              scrollToBottom(true);
            }
          }
        }
      } catch (e) {
      } finally {
        syncInProgress = false;
      }
    }

    function isMobileScreen() {
      return (typeof window !== 'undefined') && (
        window.innerWidth <= 640 ||
        (window.matchMedia && window.matchMedia('(max-width: 640px)').matches)
      );
    }

    var isScrollLocked = false;
    var prevBodyOverflow = '';
    var prevHtmlOverflow = '';
    var prevTouchAction = '';

    function lockMobileScroll() {
      if (!isMobileScreen() || isScrollLocked) return;
      isScrollLocked = true;
      try {
        prevBodyOverflow = document.body.style.overflow;
        prevHtmlOverflow = document.documentElement.style.overflow;
        prevTouchAction = document.body.style.touchAction;
        document.body.style.overflow = 'hidden';
        document.documentElement.style.overflow = 'hidden';
        document.body.style.touchAction = 'none';
      } catch (e) {}
    }

    function unlockMobileScroll() {
      if (!isScrollLocked) return;
      isScrollLocked = false;
      try {
        document.body.style.overflow = prevBodyOverflow;
        document.documentElement.style.overflow = prevHtmlOverflow;
        document.body.style.touchAction = prevTouchAction;
      } catch (e) {}
      prevBodyOverflow = '';
      prevHtmlOverflow = '';
      prevTouchAction = '';
    }

    function updateMobileViewport() {
      if (!isMobileScreen()) {
        win.style.top = '';
        win.style.left = '';
        win.style.width = '';
        win.style.height = '';
        win.style.bottom = '';
        win.style.maxHeight = '';
        return;
      }
      if (!isOpen) return;

      if (window.visualViewport) {
        var vv = window.visualViewport;
        var topPx = Math.max(0, Math.round(vv.offsetTop));
        var leftPx = Math.max(0, Math.round(vv.offsetLeft));
        var heightPx = Math.round(vv.height);
        var widthPx = Math.round(vv.width);

        win.style.setProperty('position', 'fixed', 'important');
        win.style.setProperty('top', topPx + 'px', 'important');
        win.style.setProperty('left', leftPx + 'px', 'important');
        win.style.setProperty('width', widthPx + 'px', 'important');
        win.style.setProperty('height', heightPx + 'px', 'important');
        win.style.setProperty('max-height', heightPx + 'px', 'important');
        win.style.setProperty('bottom', 'auto', 'important');
      } else {
        win.style.setProperty('position', 'fixed', 'important');
        win.style.setProperty('top', '0px', 'important');
        win.style.setProperty('left', '0px', 'important');
        win.style.setProperty('width', '100vw', 'important');
        win.style.setProperty('height', '100%', 'important');
        win.style.setProperty('max-height', '100%', 'important');
        win.style.setProperty('bottom', '0px', 'important');
      }

      scrollToBottom(false);
    }

    function openWidget() {
      isOpen = true;
      closePreChatModal();
      win.style.display = 'flex';
      wrapper.classList.add('is-chat-open');

      // Фиксация события WIDGET_OPEN (первое открытие виджета в текущей сессии)
      var KEY_OPEN_SENT = 'getvoxly_tracked_open_' + channelAccountId + '_' + sessionId;
      if (!safeSessionStorage.getItem(KEY_OPEN_SENT)) {
        safeSessionStorage.setItem(KEY_OPEN_SENT, 'true');
        sendWidgetAnalyticsEvent('WIDGET_OPEN', {
          pageUrl: typeof window !== 'undefined' ? window.location.href : '',
        });
      }

      if (isMobileScreen()) {
        lockMobileScroll();
        updateMobileViewport();
      }
      scrollToBottom(false);
      if (inputEl) {
        adjustInputHeight();
      }
      if (!isMobileScreen() && inputEl && typeof inputEl.focus === 'function') {
        setTimeout(function () {
          inputEl.focus();
          adjustInputHeight();
        }, 100);
      }
      initSession();
      syncHistoryFromServer();
      if (!historyPollTimer) {
        historyPollTimer = setInterval(syncHistoryFromServer, 4000);
      }
    }

    function closeWidget() {
      isOpen = false;
      closePreChatModal();
      win.style.display = 'none';
      wrapper.classList.remove('is-chat-open');
      unlockMobileScroll();
      if (historyPollTimer) {
        clearInterval(historyPollTimer);
        historyPollTimer = null;
      }
      win.style.top = '';
      win.style.left = '';
      win.style.width = '';
      win.style.height = '';
      win.style.bottom = '';
      win.style.maxHeight = '';
      if (badge) {
        badge.style.display = (currentConfig && currentConfig.badgeEnabled === false) ? 'none' : '';
      }
    }

    function toggleWidget() {
      if (isOpen) {
        closeWidget();
      } else {
        openWidget();
      }
    }

    if (bubble) bubble.addEventListener('click', toggleWidget);
    if (badge) badge.addEventListener('click', openWidget);
    if (closeBtn) closeBtn.addEventListener('click', closeWidget);

    function generateZwToken() {
      var chars = '0123456789abcdef';
      var out = '';
      for (var i = 0; i < 6; i++) {
        out += chars.charAt(Math.floor(Math.random() * 16));
      }
      return out;
    }

    function encodeZeroWidth(hexToken) {
      var clean = String(hexToken || '').toLowerCase();
      if (!/^[0-9a-f]{4,8}$/.test(clean)) return '';
      var ZERO = '\u200B';
      var ONE = '\u200C';
      var FRAME = '\u200D';
      var bits = '';
      for (var i = 0; i < clean.length; i++) {
        var nibble = parseInt(clean.charAt(i), 16).toString(2);
        while (nibble.length < 4) nibble = '0' + nibble;
        bits += nibble;
      }
      var res = FRAME;
      for (var b = 0; b < bits.length; b++) {
        res += bits.charAt(b) === '1' ? ONE : ZERO;
      }
      return res + FRAME;
    }

    function generateSessionToken() {
      var chars = '0123456789abcdef';
      var out = 'ref_';
      for (var i = 0; i < 16; i++) {
        out += chars.charAt(Math.floor(Math.random() * 16));
      }
      return out;
    }

    function escapeHtmlAttr(str) {
      return String(str || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function refreshLiveTrackingIds() {
      try {
        var liveYm = getCookie('_ym_uid');
        if (liveYm) ymUid = liveYm;
        var liveYandexUid = getCookie('yandexuid');
        if (liveYandexUid) yandexuid = liveYandexUid;
        var liveGa = getCookie('_ga');
        if (liveGa) gaId = liveGa;
      } catch (e) {}
    }

    function sendPreChatLeadBeacon(payload) {
      var url = 'https://api.getvoxly.ru/api/v1/analytics/pre-chat-lead';
      var bodyStr = JSON.stringify(payload);
      try {
        if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
          var blob = new Blob([bodyStr], { type: 'application/json' });
          if (navigator.sendBeacon(url, blob)) {
            return;
          }
        }
      } catch (e) {}
      try {
        fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: bodyStr,
          keepalive: true
        }).catch(function () {});
      } catch (e) {}
    }

    function buildMessengerDirectUrl(mType, baseUrl, accountType, msgText, zwToken, sessionToken) {
      var cleanBase = String(baseUrl || '').split('?')[0];
      var textWithZw = String(msgText || '').trim() + encodeZeroWidth(zwToken);
      if (mType === 'whatsapp') {
        return cleanBase + '?text=' + encodeURIComponent(textWithZw);
      }
      if (mType === 'telegram') {
        if (accountType === 'bot') {
          return cleanBase + '?start=' + encodeURIComponent(sessionToken);
        }
        return cleanBase + '?text=' + encodeURIComponent(textWithZw);
      }
      if (mType === 'max') {
        if (cleanBase.indexOf('/u/') !== -1) {
          return cleanBase;
        }
        return cleanBase + '?start=' + encodeURIComponent(sessionToken);
      }
      return baseUrl;
    }

    function navigateToMessenger(finalUrl) {
      if (!finalUrl) return;
      if (isMobileScreen()) {
        window.location.href = finalUrl;
      } else {
        window.open(finalUrl, '_blank', 'noopener,noreferrer');
      }
    }

    function fireYandexGoal(goalName) {
      try {
        var goalKey = 'getvoxly_ym_goal_' + channelAccountId + '_' + goalName;
        if (safeSessionStorage.getItem(goalKey)) return;
        if (typeof window.ym === 'function') {
          var counters = [];
          if (window.Ya && window.Ya.Metrika2 && typeof window.Ya.Metrika2.counters === 'function') {
            counters = window.Ya.Metrika2.counters() || [];
          }
          if (counters.length > 0) {
            safeSessionStorage.setItem(goalKey, '1');
            for (var c = 0; c < counters.length; c++) {
              if (counters[c] && counters[c].id) {
                window.ym(counters[c].id, 'reachGoal', goalName);
              }
            }
          }
        }
      } catch (err) {}
    }

    function trackMessengerClick(mType, spamFlags) {
      if (spamFlags && (spamFlags.isPasted || spamFlags.hasUrl)) {
        return;
      }
      try {
        if (typeof window.ym === 'function') {
          var counters = [];
          if (window.Ya && window.Ya.Metrika2 && typeof window.Ya.Metrika2.counters === 'function') {
            counters = window.Ya.Metrika2.counters() || [];
          }
          for (var c = 0; c < counters.length; c++) {
            if (counters[c] && counters[c].id) {
              window.ym(counters[c].id, 'reachGoal', 'getvoxly_click_' + mType);
              window.ym(counters[c].id, 'reachGoal', 'getvoxly_messenger_click');
            }
          }
        }
      } catch (err) {}
      try {
        if (typeof window.gtag === 'function') {
          window.gtag('event', 'getvoxly_click_' + mType, { event_category: 'messenger', event_label: mType });
          window.gtag('event', 'getvoxly_messenger_click', { event_category: 'messenger', event_label: mType });
        }
      } catch (err) {}
    }

    // A/B тестирование двухшагового пре-чат модала
    var abPrechatVariant = safeStorage.getItem('getvoxly_ab_prechat');
    if (!abPrechatVariant) {
      abPrechatVariant = Math.random() < 0.5 ? 'modal' : 'direct';
      safeStorage.setItem('getvoxly_ab_prechat', abPrechatVariant);
    }

    function sendPreChatTelemetry(eventType, mType, meta) {
      try {
        var payload = {
          sessionId: visitorId,
          eventType: eventType,
          abVariant: abPrechatVariant,
          messengerType: mType || null,
          channelAccountId: channelAccountId,
          metadata: meta || {}
        };
        fetch('https://api.getvoxly.ru/api/v1/analytics/pre-chat-telemetry', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          keepalive: true
        }).catch(function () {});
      } catch (e) {}
    }

    var prechatModalEl = document.getElementById('getvoxly-prechat-modal');

    function closePreChatModal() {
      if (prechatModalEl) {
        prechatModalEl.classList.remove('is-open');
        prechatModalEl.style.setProperty('display', 'none', 'important');
        prechatModalEl.innerHTML = '';
      }
    }

    function openPreChatModal(mType, targetUrl, btnMeta) {
      if (!prechatModalEl) return;
      refreshLiveTrackingIds();

      var meta = btnMeta || {};
      var accountType = meta.accountType || (mType === 'whatsapp' ? 'whatsapp' : mType === 'max' ? 'max' : 'user_api');
      var targetAccountId = meta.targetAccountId || null;
      var baseUrl = meta.baseUrl || String(targetUrl || '').split('?')[0];

      var isTg = mType === 'telegram';
      var isMax = mType === 'max';
      var themeClass = isTg ? 'theme-telegram' : isMax ? 'theme-max' : 'theme-whatsapp';
      var btnClass = isTg ? 'btn-telegram' : isMax ? 'btn-max' : 'btn-whatsapp';
      var titleText = (currentConfig && currentConfig.consultantName)
        ? currentConfig.consultantName
        : (isTg ? t('prechatTgTitle') : isMax ? t('prechatMaxTitle') : t('prechatWaTitle'));
      var subText = isTg ? t('prechatTgSub') : isMax ? t('prechatMaxSub') : t('prechatWaSub');
      var ctaText = isTg ? t('prechatTgCta') : isMax ? t('prechatMaxCta') : t('prechatWaCta');

      var messengerIconSvg = isTg
        ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.75-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/></svg>'
        : isMax
          ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>'
          : '<svg width="18" height="18" viewBox="0 0 24 24" fill="#ffffff"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91C2.13 13.66 2.59 15.36 3.45 16.86L2.05 22L7.3 20.62C8.75 21.41 10.38 21.83 12.04 21.83C17.5 21.83 21.95 17.38 21.95 11.92C21.95 9.27 20.92 6.78 19.05 4.91C17.18 3.03 14.69 2 12.04 2M12.05 3.67C14.25 3.67 16.31 4.53 17.87 6.09C19.42 7.65 20.28 9.72 20.28 11.92C20.28 16.46 16.58 20.15 12.04 20.15C10.56 20.15 9.11 19.76 7.85 19.01L7.55 18.83L4.43 19.65L5.26 16.61L5.06 16.29C4.24 14.99 3.8 13.47 3.8 11.91C3.81 7.37 7.5 3.67 12.05 3.67M9.53 7.34C9.36 7.34 9.09 7.4 8.87 7.65C8.65 7.89 8.02 8.49 8.02 9.71C8.02 10.93 8.91 12.11 9.03 12.27C9.15 12.44 10.74 14.98 13.23 15.96C15.3 16.77 15.72 16.61 16.17 16.57C16.62 16.53 17.62 15.98 17.83 15.4C18.04 14.81 18.04 14.31 17.98 14.21C17.92 14.1 17.76 14.04 17.51 13.92C17.27 13.79 16.07 13.2 15.85 13.12C15.63 13.04 15.46 13 15.3 13.25C15.13 13.49 14.66 14.04 14.52 14.21C14.38 14.37 14.24 14.4 14 14.27C13.75 14.15 12.96 13.89 12.03 13.06C11.3 12.41 10.81 11.61 10.67 11.36C10.53 11.12 10.65 10.99 10.78 10.86C10.89 10.75 11.03 10.57 11.16 10.42C11.28 10.27 11.32 10.16 11.41 9.99C11.49 9.83 11.45 9.68 11.39 9.56C11.33 9.44 10.83 8.21 10.62 7.71C10.42 7.22 10.21 7.29 10.06 7.28C9.92 7.27 9.75 7.27 9.58 7.27"/></svg>';

      var avatarHtml = (currentConfig && currentConfig.avatarType === 'photo' && currentConfig.consultantAvatar)
        ? '<img src="' + escapeHtmlAttr(resolveAssetUrl(currentConfig.consultantAvatar)) + '" alt="" style="width:100%;height:100%;object-fit:cover;border-radius:50%;">'
        : messengerIconSvg;

      var greetingText = (currentConfig && currentConfig.greeting)
        ? currentConfig.greeting
        : t('prechatDefaultGreeting');

      var initialName = escapeHtmlAttr(safeStorage.getItem('getvoxly_client_name') || '');
      var initialPhone = escapeHtmlAttr(safeStorage.getItem('getvoxly_client_phone') || '');
      var msgPlaceholder = isMax ? t('prechatMaxMsgPlaceholder') : t('prechatMsgPlaceholder');
      var footerText = (isMax && baseUrl.indexOf('/u/') !== -1) ? t('prechatMaxClipboardHint') : t('prechatFooterNote');

      prechatModalEl.innerHTML =
        '<div class="getvoxly-prechat-card">' +
          '<div class="getvoxly-prechat-header ' + themeClass + '">' +
            '<div class="getvoxly-prechat-header-left">' +
              '<div class="getvoxly-prechat-avatar">' + avatarHtml + '</div>' +
              '<div>' +
                '<div class="getvoxly-prechat-title">' + escapeHtmlAttr(titleText) + '</div>' +
                '<div class="getvoxly-prechat-sub"><span class="getvoxly-prechat-online-dot"></span><span>' + escapeHtmlAttr(subText) + '</span></div>' +
              '</div>' +
            '</div>' +
            '<button class="getvoxly-prechat-close" id="getvoxly-prechat-btn-close" type="button" title="' + escapeHtmlAttr(t('prechatCloseTitle')) + '">' +
              '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">' +
                '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>' +
              '</svg>' +
            '</button>' +
          '</div>' +
          '<div class="getvoxly-prechat-body ' + themeClass + '">' +
            '<div class="getvoxly-prechat-bubble">' + escapeHtmlAttr(greetingText) + '</div>' +
            '<div class="getvoxly-prechat-form-card">' +
              '<div class="getvoxly-prechat-field">' +
                '<label class="getvoxly-prechat-label">' + escapeHtmlAttr(t('prechatNameLabel')) + '</label>' +
                '<input class="getvoxly-prechat-input" id="getvoxly-prechat-input-name" placeholder="' + escapeHtmlAttr(t('prechatNamePlaceholder')) + '" value="' + initialName + '" autocomplete="name" />' +
              '</div>' +
              '<div class="getvoxly-prechat-field">' +
                '<label class="getvoxly-prechat-label">' + escapeHtmlAttr(t('prechatPhoneLabel')) + '</label>' +
                '<input class="getvoxly-prechat-input" id="getvoxly-prechat-input-phone" type="tel" placeholder="' + escapeHtmlAttr(t('prechatPhonePlaceholder')) + '" value="' + initialPhone + '" autocomplete="tel" />' +
              '</div>' +
              '<div class="getvoxly-prechat-field">' +
                '<label class="getvoxly-prechat-label">' + escapeHtmlAttr(t('prechatMsgLabel')) + '</label>' +
                '<textarea class="getvoxly-prechat-textarea" id="getvoxly-prechat-input-msg" placeholder="' + escapeHtmlAttr(msgPlaceholder) + '"></textarea>' +
              '</div>' +
              '<div class="getvoxly-prechat-error" id="getvoxly-prechat-error"></div>' +
              '<button class="getvoxly-prechat-submit ' + btnClass + '" id="getvoxly-prechat-btn-submit" type="button">' +
                messengerIconSvg + '<span>' + escapeHtmlAttr(ctaText) + '</span>' +
              '</button>' +
              '<div class="getvoxly-prechat-footer-note">' + escapeHtmlAttr(footerText) + '</div>' +
            '</div>' +
          '</div>' +
        '</div>';

      prechatModalEl.classList.add('is-open');
      prechatModalEl.style.setProperty('display', 'flex', 'important');

      var nameInput = document.getElementById('getvoxly-prechat-input-name');
      var phoneInput = document.getElementById('getvoxly-prechat-input-phone');
      var msgInput = document.getElementById('getvoxly-prechat-input-msg');
      var errEl = document.getElementById('getvoxly-prechat-error');
      var closeBtn = document.getElementById('getvoxly-prechat-btn-close');
      var submitBtn = document.getElementById('getvoxly-prechat-btn-submit');

      var isPastedFlag = false;
      var firstKeyAt = 0;

      if (msgInput) {
        msgInput.addEventListener('paste', function () {
          isPastedFlag = true;
        });
        msgInput.addEventListener('input', function () {
          if (!firstKeyAt) firstKeyAt = Date.now();
          if (errEl) errEl.style.setProperty('display', 'none', 'important');
        });
      }

      if (nameInput && !nameInput.value) {
        nameInput.focus();
      } else if (msgInput) {
        msgInput.focus();
      }

      if (closeBtn) {
        closeBtn.addEventListener('click', closePreChatModal);
      }

      prechatModalEl.addEventListener('click', function (e) {
        if (e.target === prechatModalEl) {
          closePreChatModal();
        }
      });

      if (submitBtn) {
        submitBtn.addEventListener('click', function () {
          var clientName = nameInput ? (nameInput.value || '').trim() : '';
          var clientPhone = phoneInput ? (phoneInput.value || '').trim() : '';
          var clientMsg = msgInput ? (msgInput.value || '').trim() : '';

          if (!clientName || !clientMsg) {
            if (errEl) {
              errEl.textContent = t('prechatRequiredError');
              errEl.style.setProperty('display', 'block', 'important');
            }
            return;
          }

          safeStorage.setItem('getvoxly_client_name', clientName);
          if (clientPhone) {
            safeStorage.setItem('getvoxly_client_phone', clientPhone);
          }

          var hasUrlFlag = /(((https?:\/\/)|(www\.))[^\s]+)/i.test(clientMsg);
          var typingMsVal = firstKeyAt ? Math.max(0, Date.now() - firstKeyAt) : 0;
          var zwToken = generateZwToken();
          var sessionToken = generateSessionToken();

          refreshLiveTrackingIds();

          var payload = {
            name: clientName,
            phone: clientPhone || null,
            message: clientMsg,
            messenger: mType,
            channelAccountId: channelAccountId,
            targetAccountId: targetAccountId,
            sessionId: sessionToken,
            zwToken: zwToken,
            abVariant: abPrechatVariant,
            customNote: clientMsg,
            isPasted: isPastedFlag,
            hasUrl: hasUrlFlag,
            typingMs: typingMsVal,
            gaClientId: typeof gaId !== 'undefined' ? gaId : null,
            ymClientId: typeof ymUid !== 'undefined' ? ymUid : null,
            yandexuid: typeof yandexuid !== 'undefined' ? yandexuid : null,
            gclid: (clickIds && clickIds.gclid) || null,
            gbraid: (clickIds && clickIds.gbraid) || null,
            wbraid: (clickIds && clickIds.wbraid) || null,
            yclid: (clickIds && clickIds.yclid) || null,
            fbclid: (clickIds && clickIds.fbclid) || null,
            vkclid: (clickIds && clickIds.vkclid) || null,
            utm: utmTags || {},
            referrer: typeof document !== 'undefined' ? document.referrer : '',
            pageUrl: typeof window !== 'undefined' ? window.location.href : ''
          };

          sendPreChatLeadBeacon(payload);
          trackMessengerClick(mType, { isPasted: isPastedFlag, hasUrl: hasUrlFlag });

          if (isMax && baseUrl.indexOf('/u/') !== -1 && typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
            try {
              navigator.clipboard.writeText(clientMsg).catch(function () {});
            } catch (e) {}
          }

          var finalUrl = buildMessengerDirectUrl(mType, baseUrl, accountType, clientMsg, zwToken, sessionToken) || targetUrl;
          closePreChatModal();
          navigateToMessenger(finalUrl);
        });
      }
    }

    if (msgContainer) {
      msgContainer.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a') : null;
        if (!a) return;
        var isTg = a.classList.contains('btn-telegram') || a.classList.contains('is-telegram');
        var isWa = a.classList.contains('btn-whatsapp') || a.classList.contains('is-whatsapp');
        var isMax = a.classList.contains('btn-max') || a.classList.contains('is-max');
        var mType = isTg ? 'telegram' : isWa ? 'whatsapp' : isMax ? 'max' : 'generic';

        var accountType = a.getAttribute('data-account-type') || (isWa ? 'whatsapp' : isMax ? 'max' : 'user_api');
        var targetAccountId = a.getAttribute('data-target-account-id') || null;
        var baseUrl = a.getAttribute('data-base-url') || (a.getAttribute('href') || '').split('?')[0];

        var prechatCfg = currentConfig && currentConfig.prechatModal;
        var isModalActive = prechatCfg ? prechatCfg.enabled !== false : true;

        if (isModalActive && (isTg || isWa || isMax) && abPrechatVariant === 'modal') {
          e.preventDefault();
          sendPreChatTelemetry('modal_open', mType);
          openPreChatModal(mType, a.getAttribute('href') || '', {
            accountType: accountType,
            targetAccountId: targetAccountId,
            baseUrl: baseUrl
          });
          return;
        }

        // Direct-режим: фиксируем клик и Zero-Width/sessionToken синхронно до перехода
        if (isTg || isWa || isMax) {
          refreshLiveTrackingIds();
          var zwToken = generateZwToken();
          var sessionToken = generateSessionToken();
          var defaultGreeting = currentConfig && currentConfig.locale === 'en' ? 'Hello!' : 'Здравствуйте!';

          sendPreChatLeadBeacon({
            name: safeStorage.getItem('getvoxly_client_name') || t('prechatDefaultVisitorName'),
            phone: safeStorage.getItem('getvoxly_client_phone') || null,
            message: defaultGreeting,
            messenger: mType,
            channelAccountId: channelAccountId,
            targetAccountId: targetAccountId,
            sessionId: sessionToken,
            zwToken: zwToken,
            abVariant: 'direct',
            customNote: defaultGreeting,
            gaClientId: typeof gaId !== 'undefined' ? gaId : null,
            ymClientId: typeof ymUid !== 'undefined' ? ymUid : null,
            yandexuid: typeof yandexuid !== 'undefined' ? yandexuid : null,
            gclid: (clickIds && clickIds.gclid) || null,
            gbraid: (clickIds && clickIds.gbraid) || null,
            wbraid: (clickIds && clickIds.wbraid) || null,
            yclid: (clickIds && clickIds.yclid) || null,
            fbclid: (clickIds && clickIds.fbclid) || null,
            vkclid: (clickIds && clickIds.vkclid) || null,
            utm: utmTags || {},
            referrer: typeof document !== 'undefined' ? document.referrer : '',
            pageUrl: typeof window !== 'undefined' ? window.location.href : ''
          });

          sendPreChatTelemetry('direct_click', mType);
          trackMessengerClick(mType, { isPasted: false, hasUrl: false });

          var directUrl = buildMessengerDirectUrl(mType, baseUrl, accountType, defaultGreeting, zwToken, sessionToken);
          if (directUrl) {
            e.preventDefault();
            navigateToMessenger(directUrl);
          }
        }
      });
    }

    // Глобальный перехват кастомных кнопок на сайте (.getvoxly-wa / .getvoxly-tg / .getvoxly-max)
    // и обогащение внешних Smart Links (https://api.getvoxly.ru/to/...) клиентскими ID
    if (typeof document !== 'undefined' && !window.__gvx_global_links_bound__) {
      window.__gvx_global_links_bound__ = true;
      document.addEventListener('click', function (e) {
        var el = e.target && e.target.closest ? e.target.closest('.getvoxly-wa, .getvoxly-tg, .getvoxly-max, a[href*="/to/"]') : null;
        if (!el) return;
        if (msgContainer && msgContainer.contains(el)) return;

        var customType = el.classList.contains('getvoxly-wa')
          ? 'whatsapp'
          : el.classList.contains('getvoxly-tg')
            ? 'telegram'
            : el.classList.contains('getvoxly-max')
              ? 'max'
              : null;

        if (customType && currentConfig && Array.isArray(currentConfig.messengerButtons)) {
          for (var idx = 0; idx < currentConfig.messengerButtons.length; idx++) {
            var btnItem = currentConfig.messengerButtons[idx];
            if (btnItem && btnItem.type === customType) {
              e.preventDefault();
              sendPreChatTelemetry('modal_open', customType);
              openPreChatModal(customType, btnItem.url, {
                accountType: btnItem.accountType || customType,
                targetAccountId: btnItem.channelAccountId || null,
                baseUrl: btnItem.url
              });
              return;
            }
          }
        }

        if (el.tagName === 'A') {
          var rawHref = el.getAttribute('href') || '';
          if (rawHref.indexOf('getvoxly.ru/to/') !== -1 || rawHref.indexOf('/to/') === 0) {
            try {
              refreshLiveTrackingIds();
              var parsedUrl = new URL(rawHref, window.location.href);
              if (ymUid && !parsedUrl.searchParams.get('ym_client_id')) parsedUrl.searchParams.set('ym_client_id', ymUid);
              if (yandexuid && !parsedUrl.searchParams.get('yandexuid')) parsedUrl.searchParams.set('yandexuid', yandexuid);
              if (gaId && !parsedUrl.searchParams.get('ga_client_id')) parsedUrl.searchParams.set('ga_client_id', gaId);
              if (clickIds && clickIds.yclid && !parsedUrl.searchParams.get('yclid')) parsedUrl.searchParams.set('yclid', clickIds.yclid);
              if (clickIds && clickIds.gclid && !parsedUrl.searchParams.get('gclid')) parsedUrl.searchParams.set('gclid', clickIds.gclid);
              if (clickIds && clickIds.fbclid && !parsedUrl.searchParams.get('fbclid')) parsedUrl.searchParams.set('fbclid', clickIds.fbclid);
              if (clickIds && clickIds.vkclid && !parsedUrl.searchParams.get('vkclid')) parsedUrl.searchParams.set('vkclid', clickIds.vkclid);
              if (utmTags) {
                ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(function (uKey) {
                  if (utmTags[uKey] && !parsedUrl.searchParams.get(uKey)) {
                    parsedUrl.searchParams.set(uKey, utmTags[uKey]);
                  }
                });
              }
              if (!parsedUrl.searchParams.get('page_url')) {
                parsedUrl.searchParams.set('page_url', window.location.href);
              }
              el.setAttribute('href', parsedUrl.toString());
            } catch (err) {}
          }
        }
      });
    }

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', updateMobileViewport);
      window.visualViewport.addEventListener('scroll', updateMobileViewport);
    }
    window.addEventListener('resize', updateMobileViewport);
    window.addEventListener('orientationchange', function () {
      setTimeout(updateMobileViewport, 200);
    });

    if (inputEl) {
      inputEl.addEventListener('focus', function () {
        if (isMobileScreen()) {
          setTimeout(updateMobileViewport, 60);
          setTimeout(updateMobileViewport, 180);
          setTimeout(updateMobileViewport, 320);
        }
      });
      inputEl.addEventListener('blur', function () {
        if (isMobileScreen()) {
          setTimeout(updateMobileViewport, 80);
        }
      });
    }

    // Фоновая инициализация сессии на сервере
    initSession();

    async function initSession() {
      if (sessionInitialized) return;
      try {
        sendTelemetry('init_fetch_start', channelAccountId);

        var pageMeta = getPageMetadata();
        var res = await fetch(apiUrl + '/api/v1/public/chat/init/' + channelAccountId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            visitorId: visitorId || undefined,
            pageUrl: pageMeta.pageUrl || undefined,
            pageTitle: pageMeta.pageTitle || undefined,
            pathname: pageMeta.pathname || undefined,
            referrer: pageMeta.referrer || undefined,
          }),
        });

        // 404 = аккаунт удален, 403 = чат отключен, 410 = ресурс удален
        if (res.status === 404 || res.status === 403 || res.status === 410) {
          sendTelemetry('init_account_terminated', res.status);
          destroyWidget('Account deleted or disabled: HTTP ' + res.status, true);
          return;
        }

        if (res.ok) {
          sessionInitialized = true;
          var data = (await res.json()).data;
          if (data && (data.enabled === false || data.is_enabled === false || data.status === 'disabled')) {
            sendTelemetry('init_widget_disabled_flag', 'disabled');
            destroyWidget('Widget disabled in config', true);
            return;
          }
          currentConfig = data;
          if (data && (data.locale || data.language)) {
            currentLocale = normalizeLocale(data.locale || data.language);
          }
          applyLocalizedChrome();
          sendTelemetry('init_success', data.mascotId || 'none');

          // Аккаунт активен: отображаем виджет на сайте
          wrapper.style.removeProperty('display');

          // Фиксация события VISIT (просмотр страницы с виджетом, 1 раз за сессию)
          var KEY_VISIT_SENT = 'getvoxly_tracked_visit_' + channelAccountId + '_' + sessionId;
          if (!safeSessionStorage.getItem(KEY_VISIT_SENT)) {
            safeSessionStorage.setItem(KEY_VISIT_SENT, 'true');
            sendWidgetAnalyticsEvent('VISIT', {
              pageUrl: typeof window !== 'undefined' ? window.location.href : '',
              referrer: typeof document !== 'undefined' ? (document.referrer || undefined) : undefined,
              screen: dfp ? dfp.screen : undefined,
              visitCount: visitCount,
              clickIds: clickIds || undefined,
              utm: utmTags || undefined,
            });
          }

          if (data.visitorId) {
            visitorId = data.visitorId;
            safeStorage.setItem(STORAGE_KEY_VISITOR, visitorId);
          }
          syncHistoryFromServer();

          // Установка акцентного цвета
          var accent = data.accentColor || '#6366F1';
          wrapper.style.setProperty('--accent-color', accent);
          wrapper.style.setProperty('--badge-color', accent);
          win.style.setProperty('--accent-color', accent);

          // Настройка эффекта привлечения внимания к кнопке
          if (bubble) {
            bubble.classList.remove(
              'getvoxly-effect-none',
              'getvoxly-effect-shimmer',
              'getvoxly-effect-pulse',
              'getvoxly-effect-glow',
              'getvoxly-effect-bounce',
              'is-continuous'
            );
            var attentionEff = data.attentionEffect || 'shimmer';
            var attentionInt = typeof data.attentionInterval === 'number' ? data.attentionInterval : 5;
            if (data.attentionEnabled === false) {
              attentionEff = 'none';
            }
            if (attentionEff && attentionEff !== 'none') {
              bubble.classList.add('getvoxly-effect-' + attentionEff);
              if (attentionInt === 0) {
                bubble.classList.add('is-continuous');
              } else {
                var dur = attentionInt === 3 ? 4 : attentionInt === 5 ? 6 : attentionInt === 10 ? 12 : attentionInt === 15 ? 18 : (attentionInt + 1.2);
                bubble.style.setProperty('--attention-duration', dur + 's');
              }
            } else {
              bubble.classList.add('getvoxly-effect-none');
            }
          }

          // Настройка всплывающего бейджа и динамической смены фраз
          var badgeEl = document.getElementById('getvoxly-badge');
          if (badgeEl) {
            if (data.badgeEnabled === false) {
              badgeEl.style.display = 'none';
              if (window.__gvx_badge_timer) {
                clearInterval(window.__gvx_badge_timer);
                window.__gvx_badge_timer = null;
              }
            } else {
              var badgePhrases = [];
              if (Array.isArray(data.badgeTexts) && data.badgeTexts.length > 0) {
                badgePhrases = data.badgeTexts.map(function (s) { return String(s).trim(); }).filter(Boolean);
              } else if (typeof data.badgeTexts === 'string' && data.badgeTexts.trim()) {
                badgePhrases = data.badgeTexts.split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
              } else if (typeof data.badgeText === 'string' && data.badgeText.trim()) {
                badgePhrases = [data.badgeText.trim()];
              }

              if (badgePhrases.length === 0) {
                badgePhrases = [t('badgeDefault')];
              }

              var badgeCurrentIdx = 0;
              badgeEl.textContent = badgePhrases[0];
              if (!isOpen) {
                badgeEl.style.display = '';
              }

              if (window.__gvx_badge_timer) {
                clearInterval(window.__gvx_badge_timer);
                window.__gvx_badge_timer = null;
              }

              if (badgePhrases.length > 1) {
                var intervalSec = Math.max(2, (data.badgeRotateIntervalSec || 5));
                window.__gvx_badge_timer = setInterval(function () {
                  if (isOpen) return;
                  badgeEl.classList.add('is-animating');
                  setTimeout(function () {
                    badgeCurrentIdx = (badgeCurrentIdx + 1) % badgePhrases.length;
                    badgeEl.textContent = badgePhrases[badgeCurrentIdx];
                    badgeEl.classList.remove('is-animating');
                  }, 250);
                }, intervalSec * 1000);
              }
            }
          }

          // Тема: виджет GETVOXLY принудительно работает в светлой теме
          win.classList.remove('is-dark-theme');

          // Шапка виджета: имя консультанта и статус
          if (headerName) {
            headerName.textContent = data.consultantName || data.title || (data.tenantName + ' (' + data.botName + ')');
          }
          if (headerSub) {
            headerSub.textContent = data.consultantName
              ? (data.title || t('defaultTitle'))
              : (data.isAiEnabled ? (data.botName || t('defaultAiSubOnline')) : t('defaultSubOnline'));
          }

          // Позиционирование (слева / справа)
          if (data.position === 'bottom-left') {
            wrapper.classList.add('position-left');
            win.classList.add('position-left');
          }

          if (data.placeholder && inputEl) {
            inputEl.placeholder = data.placeholder;
          }

          // Поддержка интерактивного 3D-маскота или фото консультанта
          var assetBaseUrl = 'https://getvoxly.ru';
          var MASCOT_MAP = {
            voxly_robot: 'drone',
            friendly_fox: 'fox',
            smart_cat: 'cat',
            cyber_owl: 'scout',
            happy_alien: 'crt',
            friendly_panda: 'otter',
            tech_ninja: 'kamran',
          };

          var resolvedId = data.mascotId || 'drone';
          if (MASCOT_MAP[resolvedId]) {
            resolvedId = MASCOT_MAP[resolvedId];
          }

          var directionsUrl = assetBaseUrl + '/mascots/' + resolvedId + '-directions.webp';
          var reactionsUrl = assetBaseUrl + '/mascots/' + resolvedId + '-reactions.webp';

          if (resolvedId === 'custom' || data.customMascotDirections) {
            directionsUrl = data.customMascotDirections || directionsUrl;
            reactionsUrl = data.customMascotReactions || data.customMascotDirections || directionsUrl;
          }
          data._directionsUrl = directionsUrl;
          data._reactionsUrl = reactionsUrl;
          currentConfig = data;

          // Обновление мини-аватаров и имен во всех уже отрисованных сообщениях бота
          if (messagesContainer) {
            var botAvatars = messagesContainer.querySelectorAll('.getvoxly-msg-bot-avatar');
            var newAvatarHtml = createMiniAvatarHtml();
            for (var a = 0; a < botAvatars.length; a++) {
              botAvatars[a].innerHTML = newAvatarHtml;
            }
            if (data.consultantName) {
              var botContents = messagesContainer.querySelectorAll('.getvoxly-msg-bot-content');
              for (var c = 0; c < botContents.length; c++) {
                if (!botContents[c].querySelector('.getvoxly-msg-bot-author')) {
                  var authorEl = document.createElement('div');
                  authorEl.className = 'getvoxly-msg-bot-author';
                  authorEl.textContent = data.consultantName;
                  botContents[c].insertBefore(authorEl, botContents[c].firstChild);
                }
              }
            }
          }

          // Обновление аватара в шапке
          if (headerAvatarInner) {
            if (data.avatarType === 'icon') {
              headerAvatarInner.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
            } else if (data.avatarType === 'photo' || (!data.avatarType && data.consultantAvatar)) {
              var headerAvatarUrl = resolveAssetUrl(data.consultantAvatar || '/miroslava.png');
              var headerFallbackSvg = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiM4ODg4ODgiIHN0cm9rZS13aWR0aD0iMiI+PHBhdGggZD0iTTE5IDIxdi0yYTQgNCAwIDAgMC00LTRIOWE0IDQgMCAwIDAtNCA0djIiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjciIHI9IjQiLz48L3N2Zz4=';
              headerAvatarInner.innerHTML = '<img src="' + headerAvatarUrl + '" alt="' + t('consultantAvatarAlt') + '" style="width:100%;height:100%;aspect-ratio:1/1;object-fit:cover;display:block;border-radius:50%;" onerror="this.onerror=null;this.src=\'' + headerFallbackSvg + '\';">';
            } else if (data.avatarType === 'mascot' && directionsUrl) {
              headerAvatarInner.innerHTML = '<div style="width:34px;height:34px;border-radius:50%;background-image:url(\'' + directionsUrl + '\');background-size:300% 300%;background-position:50% 50%;background-repeat:no-repeat;"></div>';
            } else if (directionsUrl && !data.consultantAvatar) {
              headerAvatarInner.innerHTML = '<div style="width:34px;height:34px;border-radius:50%;background-image:url(\'' + directionsUrl + '\');background-size:300% 300%;background-position:50% 50%;background-repeat:no-repeat;"></div>';
            } else {
              headerAvatarInner.innerHTML = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2"><path d="M12 8V4H8"/><rect width="16" height="12" x="4" y="8" rx="2"/><path d="M2 14h2"/><path d="M20 14h2"/><path d="M15 13v2"/><path d="M9 13v2"/></svg>';
            }
          }

          function setupMascotInteractivity(bubbleEl, spriteEl, mascotWrapEl, dUrl, rUrl) {
            if (!spriteEl) return;
            var isBooped = false;
            var boopTimer = null;

            var CLOCKWISE = [
              'right',
              'down-right',
              'down',
              'down-left',
              'left',
              'up-left',
              'up',
              'up-right',
            ];
            var POSITIONS = {
              center: '50% 50%',
              'up-left': '0% 0%',
              up: '50% 0%',
              'up-right': '100% 0%',
              left: '0% 50%',
              right: '100% 50%',
              'down-left': '0% 100%',
              down: '50% 100%',
              'down-right': '100% 100%',
            };
            var SECTOR = (Math.PI * 2) / 8;
            var HYSTERESIS = 0.12;
            var DEAD_ZONE = 36;

            function wrapAngle(angle) {
              return Math.atan2(Math.sin(angle), Math.cos(angle));
            }

            var currentSector = -1;
            function updateMascotAim(clientX, clientY) {
              if (!spriteEl || isBooped || isOpen) return;
              var b = bubbleEl.getBoundingClientRect();
              var cx = b.left + b.width / 2;
              var cy = b.top + b.height / 2;
              var dx = clientX - cx;
              var dy = clientY - cy;

              if (Math.hypot(dx, dy) < DEAD_ZONE) {
                currentSector = -1;
                spriteEl.style.setProperty('background-position', '50% 50%', 'important');
                return;
              }

              var angle = Math.atan2(dy, dx);
              if (currentSector !== -1 && Math.abs(wrapAngle(angle - currentSector * SECTOR)) < SECTOR / 2 + HYSTERESIS) {
                return;
              }

              currentSector = (Math.round(angle / SECTOR) + 8) % 8;
              var dirName = CLOCKWISE[currentSector];
              var pos = POSITIONS[dirName] || '50% 50%';
              spriteEl.style.setProperty('background-position', pos, 'important');
            }

            var rAF = null;
            var lastClientX = 0, lastClientY = 0;
            function onPointerMove(e) {
              lastClientX = e.clientX;
              lastClientY = e.clientY;
              if (rAF) return;
              rAF = window.requestAnimationFrame(function () {
                rAF = null;
                updateMascotAim(lastClientX, lastClientY);
              });
            }

            var moveEvent = window.PointerEvent ? 'pointermove' : 'mousemove';
            window.addEventListener(moveEvent, onPointerMove, { passive: true });

            if (bubbleEl) {
              bubbleEl.addEventListener('pointerdown', function () {
                if (isOpen) return;
                if (!spriteEl) return;
                isBooped = true;
                spriteEl.style.backgroundImage = 'url("' + rUrl + '")';
                spriteEl.style.setProperty('background-position', '50% 50%', 'important');
                if (mascotWrapEl) mascotWrapEl.classList.add('squashing');

                clearTimeout(boopTimer);
                boopTimer = setTimeout(function () {
                  isBooped = false;
                  spriteEl.style.backgroundImage = 'url("' + dUrl + '")';
                  if (mascotWrapEl) mascotWrapEl.classList.remove('squashing');
                  spriteEl.style.setProperty('background-position', '50% 50%', 'important');
                }, 600);
              });
            }
          }

          // Рендер плавающего маскота / фото / капсулы в кнопке
          if (data.launcherStyle === 'pill') {
            wrapper.classList.add('has-pill');
            bubble.classList.add('is-pill');
            bubble.classList.remove('is-mascot', 'is-photo');
            var pName = data.consultantName || data.title || t('defaultConsultantName');
            var pStatus = data.statusText || t('defaultStatus');
            var avatarHtml = '';

            if (data.avatarType === 'icon') {
              avatarHtml = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="' + (data.accentColor || '#4a38f5') + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';
            } else if (data.avatarType === 'photo' || (!data.avatarType && data.consultantAvatar)) {
              var pillPhotoUrl = resolveAssetUrl(data.consultantAvatar || '/miroslava.png');
              var pillFallbackSvg = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiM4ODg4ODgiIHN0cm9rZS13aWR0aD0iMiI+PHBhdGggZD0iTTE5IDIxdi0yYTQgNCAwIDAgMC00LTRIOWE0IDQgMCAwIDAtNCA0djIiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjciIHI9IjQiLz48L3N2Zz4=';
              avatarHtml = '<img class="getvoxly-bubble-pill-avatar-img" src="' + pillPhotoUrl + '" alt="' + pName + '" onerror="this.onerror=null;this.src=\'' + pillFallbackSvg + '\';">';
            } else if (data.avatarType === 'mascot' && directionsUrl) {
              avatarHtml = '<div id="getvoxly-mascot-sprite" class="getvoxly-mascot-sprite getvoxly-bubble-pill-mascot-sprite" style="background-image:url(\'' + directionsUrl + '\');"></div>';
            } else if (directionsUrl && !data.consultantAvatar) {
              avatarHtml = '<div id="getvoxly-mascot-sprite" class="getvoxly-mascot-sprite getvoxly-bubble-pill-mascot-sprite" style="background-image:url(\'' + directionsUrl + '\');"></div>';
            } else {
              avatarHtml = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="' + (data.accentColor || '#4a38f5') + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';
            }

            bubbleIcon.innerHTML =
              '<div class="getvoxly-bubble-pill-avatar-wrap">' +
                '<div class="getvoxly-bubble-pill-avatar-inner">' +
                  avatarHtml +
                '</div>' +
                '<span class="getvoxly-bubble-pill-dot"></span>' +
              '</div>' +
              '<div class="getvoxly-bubble-pill-text">' +
                '<span class="getvoxly-bubble-pill-name">' + pName + '</span>' +
                '<span class="getvoxly-bubble-pill-status">' + pStatus + '</span>' +
              '</div>';

            if (data.avatarType === 'mascot' && directionsUrl) {
              var pillSprite = bubbleIcon.querySelector('#getvoxly-mascot-sprite');
              if (pillSprite) {
                setupMascotInteractivity(bubble, pillSprite, null, directionsUrl, reactionsUrl);
              }
            }
          } else {
            wrapper.classList.remove('has-pill');
            if (data.avatarType === 'icon') {
              bubble.classList.remove('is-pill', 'is-mascot', 'is-photo');
              bubbleIcon.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';
            } else if (data.avatarType === 'photo' || (!data.avatarType && data.consultantAvatar)) {
              bubble.classList.add('is-photo');
              bubble.classList.remove('is-pill', 'is-mascot');
              var circlePhotoUrl = resolveAssetUrl(data.consultantAvatar || '/miroslava.png');
              var circleFallbackSvg = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIyNCIgaGVpZ2h0PSIyNCIgdmlld0JveD0iMCAwIDI0IDI0IiBmaWxsPSJub25lIiBzdHJva2U9IiNmZmZmZmYiIHN0cm9rZS13aWR0aD0iMiI+PHBhdGggZD0iTTE5IDIxdi0yYTQgNCAwIDAgMC00LTRIOWE0IDQgMCAwIDAtNCA0djIiLz48Y2lyY2xlIGN4PSIxMiIgY3k9IjciIHI9IjQiLz48L3N2Zz4=';
              bubbleIcon.innerHTML = '<div class="getvoxly-bubble-photo-wrap"><img class="getvoxly-bubble-photo-img" src="' + circlePhotoUrl + '" alt="' + (data.consultantName || t('consultantAvatarAlt')) + '" onerror="this.onerror=null;this.src=\'' + circleFallbackSvg + '\';"></div><span class="getvoxly-bubble-dot"></span>';
            } else if (data.avatarType === 'mascot' && directionsUrl) {
              bubble.classList.add('is-mascot');
              bubble.classList.remove('is-pill', 'is-photo');

              var mascotEl = document.createElement('div');
              mascotEl.className = 'getvoxly-mascot-wrap';
              mascotEl.id = 'getvoxly-mascot-el';

              var spriteEl = document.createElement('div');
              spriteEl.className = 'getvoxly-mascot-sprite';
              spriteEl.id = 'getvoxly-mascot-sprite';
              spriteEl.style.backgroundImage = 'url("' + directionsUrl + '")';
              spriteEl.style.setProperty('background-position', '50% 50%', 'important');

              var dot = document.createElement('span');
              dot.className = 'getvoxly-bubble-dot';

              mascotEl.appendChild(spriteEl);
              mascotEl.appendChild(dot);

              bubbleIcon.innerHTML = '';
              bubbleIcon.appendChild(mascotEl);

              setupMascotInteractivity(bubble, spriteEl, mascotEl, directionsUrl, reactionsUrl);
            } else {
              bubble.classList.remove('is-pill', 'is-mascot', 'is-photo');
              bubbleIcon.innerHTML = '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z"/></svg>';
            }
          }

          // Приветственное сообщение
          var existingMsgRows = messagesContainer ? messagesContainer.querySelectorAll('.getvoxly-msg-row') : [];
          if (existingMsgRows.length === 0 && data.greeting) {
            saveAndRenderMessage(data.greeting, false);
          }

          // Кнопки перехода в мессенджеры (Telegram, WhatsApp, MAX)
          var buttons = data.messengerButtons || [];
          if (buttons.length === 0 && (telegramBot || data.telegramBot) && data.showTelegramBanner !== false) {
            var tb = (telegramBot || data.telegramBot).replace(/^@/, '');
            buttons.push({
              type: 'telegram',
              label: 'Telegram',
              url: 'https://t.me/' + tb,
              handle: '@' + tb,
            });
          }

          // Проверяем настройку показа баннера мессенджеров (независимо от того, Telegram это, WhatsApp или MAX)
          if (msgContainer && buttons.length > 0 && data.showMessengerBanner !== false) {
            msgContainer.style.display = 'block';

            if (data.prechatModal) {
              if (data.prechatModal.abMode === 'always_modal') {
                abPrechatVariant = 'modal';
              } else if (data.prechatModal.abMode === 'always_direct') {
                abPrechatVariant = 'direct';
              }
            }
            sendPreChatTelemetry('impression', null);

            if (buttons.length === 1) {
              var b = buttons[0];
              var linkHref = b.url;
              var bAccType = b.accountType || (b.type === 'whatsapp' ? 'whatsapp' : b.type === 'max' ? 'max' : 'user_api');
              var bTargetId = b.channelAccountId || '';
              if (b.type === 'telegram') {
                if (bAccType === 'bot') {
                  linkHref += (linkHref.indexOf('?') === -1 ? '?start=ref_' + visitorId : '&start=ref_' + visitorId);
                } else {
                  var tgDef = currentConfig && currentConfig.locale === 'en' ? 'Hello!' : 'Здравствуйте!';
                  linkHref += (linkHref.indexOf('?') === -1 ? '?text=' : '&text=') + encodeURIComponent(tgDef);
                }
              } else if (b.type === 'whatsapp') {
                var waSep = linkHref.indexOf('?') === -1 ? '?' : '&';
                linkHref += waSep + 'text=' + encodeURIComponent(t('waDefaultPreText', { visitorId: visitorId }));
              } else if (b.type === 'max') {
                if (linkHref.indexOf('/u/') === -1) {
                  linkHref += (linkHref.indexOf('?') === -1 ? '?start=ref_' + visitorId : '&start=ref_' + visitorId);
                }
              }
              var iconSvg = '';

              if (b.type === 'telegram') {
                iconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.75-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/></svg>';
              } else if (b.type === 'whatsapp') {
                iconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91C2.13 13.66 2.59 15.36 3.45 16.86L2.05 22L7.3 20.62C8.75 21.41 10.38 21.83 12.04 21.83C17.5 21.83 21.95 17.38 21.95 11.92C21.95 9.27 20.92 6.78 19.05 4.91C17.18 3.03 14.69 2 12.04 2M12.05 3.67C14.25 3.67 16.31 4.53 17.87 6.09C19.42 7.65 20.28 9.72 20.28 11.92C20.28 16.46 16.58 20.15 12.04 20.15C10.56 20.15 9.11 19.76 7.85 19.01L7.55 18.83L4.43 19.65L5.26 16.61L5.06 16.29C4.24 14.99 3.8 13.47 3.8 11.91C3.81 7.37 7.5 3.67 12.05 3.67M9.53 7.34C9.36 7.34 9.09 7.4 8.87 7.65C8.65 7.89 8.02 8.49 8.02 9.71C8.02 10.93 8.91 12.11 9.03 12.27C9.15 12.44 10.74 14.98 13.23 15.96C15.3 16.77 15.72 16.61 16.17 16.57C16.62 16.53 17.62 15.98 17.83 15.4C18.04 14.81 18.04 14.31 17.98 14.21C17.92 14.1 17.76 14.04 17.51 13.92C17.27 13.79 16.07 13.2 15.85 13.12C15.63 13.04 15.46 13 15.3 13.25C15.13 13.49 14.66 14.04 14.52 14.21C14.38 14.37 14.24 14.4 14 14.27C13.75 14.15 12.96 13.89 12.03 13.06C11.3 12.41 10.81 11.61 10.67 11.36C10.53 11.12 10.65 10.99 10.78 10.86C10.89 10.75 11.03 10.57 11.16 10.42C11.28 10.27 11.32 10.16 11.41 9.99C11.49 9.83 11.45 9.68 11.39 9.56C11.33 9.44 10.83 8.21 10.62 7.71C10.42 7.22 10.21 7.29 10.06 7.28C9.92 7.27 9.75 7.27 9.58 7.27"/></svg>';
              } else if (b.type === 'max') {
                iconSvg = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>';
              }

              var actionText = t('bannerActionText');
              msgContainer.innerHTML = '<a href="' + linkHref + '" data-account-type="' + escapeHtmlAttr(bAccType) + '" data-target-account-id="' + escapeHtmlAttr(bTargetId) + '" data-base-url="' + escapeHtmlAttr(b.url) + '" target="_blank" rel="noopener noreferrer" class="getvoxly-msg-banner-single is-' + b.type + '">' +
                '<div class="getvoxly-msg-banner-left">' +
                  iconSvg +
                  '<span class="getvoxly-msg-banner-title">' + t('bannerContinueIn', { label: b.label }) + '</span>' +
                '</div>' +
                '<span class="getvoxly-msg-banner-action">' + actionText + '</span>' +
              '</a>';
            } else {
              var buttonsHtml = '';
              for (var j = 0; j < buttons.length; j++) {
                var btn = buttons[j];
                var href = btn.url;
                var btnAccType = btn.accountType || (btn.type === 'whatsapp' ? 'whatsapp' : btn.type === 'max' ? 'max' : 'user_api');
                var btnTargetId = btn.channelAccountId || '';
                if (btn.type === 'telegram') {
                  if (btnAccType === 'bot') {
                    href += (href.indexOf('?') === -1 ? '?start=ref_' + visitorId : '&start=ref_' + visitorId);
                  } else {
                    var tgDef2 = currentConfig && currentConfig.locale === 'en' ? 'Hello!' : 'Здравствуйте!';
                    href += (href.indexOf('?') === -1 ? '?text=' : '&text=') + encodeURIComponent(tgDef2);
                  }
                } else if (btn.type === 'whatsapp') {
                  var waSep2 = href.indexOf('?') === -1 ? '?' : '&';
                  href += waSep2 + 'text=' + encodeURIComponent(t('waDefaultPreText', { visitorId: visitorId }));
                } else if (btn.type === 'max') {
                  if (href.indexOf('/u/') === -1) {
                    href += (href.indexOf('?') === -1 ? '?start=ref_' + visitorId : '&start=ref_' + visitorId);
                  }
                }
                var icon = '';
                if (btn.type === 'telegram') {
                  icon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm4.64 6.8c-.15 1.58-.8 5.42-1.13 7.19-.14.75-.42 1-.68 1.03-.58.05-1.02-.38-1.58-.75-.88-.58-1.38-.94-2.23-1.5-.99-.65-.35-1.01.22-1.59.15-.15 2.71-2.48 2.76-2.69a.2.2 0 00-.05-.18c-.06-.05-.14-.03-.21-.02-.09.02-1.49.95-4.22 2.79-.4.27-.76.41-1.08.4-.36-.01-1.04-.2-1.55-.37-.63-.2-1.12-.31-1.08-.66.02-.18.27-.36.75-.55 2.92-1.27 4.86-2.11 5.83-2.51 2.78-1.16 3.35-1.36 3.73-1.36.08 0 .27.02.39.12.1.08.13.19.14.27-.01.06.01.24 0 .38z"/></svg>';
                } else if (btn.type === 'whatsapp') {
                  icon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91C2.13 13.66 2.59 15.36 3.45 16.86L2.05 22L7.3 20.62C8.75 21.41 10.38 21.83 12.04 21.83C17.5 21.83 21.95 17.38 21.95 11.92C21.95 9.27 20.92 6.78 19.05 4.91C17.18 3.03 14.69 2 12.04 2M12.05 3.67C14.25 3.67 16.31 4.53 17.87 6.09C19.42 7.65 20.28 9.72 20.28 11.92C20.28 16.46 16.58 20.15 12.04 20.15C10.56 20.15 9.11 19.76 7.85 19.01L7.55 18.83L4.43 19.65L5.26 16.61L5.06 16.29C4.24 14.99 3.8 13.47 3.8 11.91C3.81 7.37 7.5 3.67 12.05 3.67M9.53 7.34C9.36 7.34 9.09 7.4 8.87 7.65C8.65 7.89 8.02 8.49 8.02 9.71C8.02 10.93 8.91 12.11 9.03 12.27C9.15 12.44 10.74 14.98 13.23 15.96C15.3 16.77 15.72 16.61 16.17 16.57C16.62 16.53 17.62 15.98 17.83 15.4C18.04 14.81 18.04 14.31 17.98 14.21C17.92 14.1 17.76 14.04 17.51 13.92C17.27 13.79 16.07 13.2 15.85 13.12C15.63 13.04 15.46 13 15.3 13.25C15.13 13.49 14.66 14.04 14.52 14.21C14.38 14.37 14.24 14.4 14 14.27C13.75 14.15 12.96 13.89 12.03 13.06C11.3 12.41 10.81 11.61 10.67 11.36C10.53 11.12 10.65 10.99 10.78 10.86C10.89 10.75 11.03 10.57 11.16 10.42C11.28 10.27 11.32 10.16 11.41 9.99C11.49 9.83 11.45 9.68 11.39 9.56C11.33 9.44 10.83 8.21 10.62 7.71C10.42 7.22 10.21 7.29 10.06 7.28C9.92 7.27 9.75 7.27 9.58 7.27"/></svg>';
                } else if (btn.type === 'max') {
                  icon = '<svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5"/></svg>';
                }
                buttonsHtml += '<a href="' + href + '" data-account-type="' + escapeHtmlAttr(btnAccType) + '" data-target-account-id="' + escapeHtmlAttr(btnTargetId) + '" data-base-url="' + escapeHtmlAttr(btn.url) + '" target="_blank" rel="noopener noreferrer" class="getvoxly-msg-btn-pill btn-' + btn.type + '">' + icon + ' ' + btn.label + '</a>';
              }

              msgContainer.innerHTML = '<div class="getvoxly-msg-bar-multi">' +
                '<span class="getvoxly-msg-bar-title">' + t('bannerContinueInMulti') + '</span>' +
                '<div class="getvoxly-msg-buttons-row">' +
                  buttonsHtml +
                '</div>' +
              '</div>';
            }
          } else if (msgContainer) {
            msgContainer.style.display = 'none';
          }

          // Проактивное приглашение в диалог
          var isProactive = data.proactiveEnabled !== undefined ? Boolean(data.proactiveEnabled) : proactiveEnabled;
          var delaySec = (data.proactiveDelaySeconds !== undefined ? data.proactiveDelaySeconds : Math.round(proactiveDelay / 1000)) || 10;
          var proKey = 'getvoxly_proactive_shown_' + channelAccountId;

          if (isProactive && !safeSessionStorage.getItem(proKey)) {
            proactiveTimer = setTimeout(function () {
              var alreadyShown = safeSessionStorage.getItem(proKey);
              if (!alreadyShown) {
                safeSessionStorage.setItem(proKey, 'true');
                var hist = getLocalHistory();
                var userHasSpoken = hist.some(function (m) { return m.isUser; });
                if (!userHasSpoken) {
                  if (!isOpen) {
                    openWidget();
                  }
                  var proMsg = data.proactiveMessage || t('proactiveDefaultMsg');
                  var lastMsg = hist.length > 0 ? hist[hist.length - 1] : null;
                  if (!lastMsg || lastMsg.text !== proMsg) {
                    saveAndRenderMessage(proMsg, false);
                  }
                }
              }
            }, delaySec * 1000);
          }
        } else {
          sendTelemetry('init_failed_status', res.status);
          var isFatal = res.status >= 400 && res.status < 500;
          destroyWidget('Init failed with HTTP ' + res.status, isFatal);
        }
      } catch (e) {
        sendTelemetry('init_exception', e && e.message);
        console.warn('[GetVoxly] Failed to init chat session', e);
        destroyWidget('Init network exception: ' + (e && e.message), false);
      }
    }

    messageBuffer = [];
    sendTimer = null;

    async function flushMessageBuffer() {
      if (messageBuffer.length === 0) return;
      if (isBotResponding) return;
      for (var b = 0; b < messageBuffer.length; b++) {
        sentBatchTexts[messageBuffer[b]] = true;
      }
      var combinedText = messageBuffer.join(String.fromCharCode(10));
      sentBatchTexts[combinedText] = true;
      messageBuffer = [];
      await executeSendMessage(combinedText);
    }

    function extractClientPhone(val) {
      if (!val || typeof val !== 'string') return null;
      var cl = val.trim();
      var m = cl.match(/(?:^|[^\d+])(?:\+?7|8)[\s(-]*(\d{3})[\s)-]*(\d{3})[\s-]*(\d{2})[\s-]*(\d{2})(?!\d)/) ||
              cl.match(/(?:^|[^\d+])(?:\(?([9]\d{2})\)?[\s-]*(\d{3})[\s-]*(\d{2})[\s-]*(\d{2}))(?!\d)/) ||
              cl.match(/(?:^|[^\d+])(\+[1-9]\d{9,14})(?!\d)/);
      if (m) {
        var raw = m[0].trim();
        var dig = raw.replace(/\D/g, '');
        if (raw.charAt(0) === '+' && dig.length >= 10 && dig.length <= 15) {
          if (dig.charAt(0) === '7' && dig.length === 11) return '+7' + dig.slice(1);
          return '+' + dig;
        }
        if (dig.length === 11 && (dig.charAt(0) === '7' || dig.charAt(0) === '8')) {
          return '+7' + dig.slice(1);
        }
        if (dig.length === 10 && dig.charAt(0) === '9') {
          return '+7' + dig;
        }
      }
      var onlyDig = cl.replace(/\D/g, '');
      if (onlyDig.length === 11 && (onlyDig.charAt(0) === '7' || onlyDig.charAt(0) === '8')) {
        return '+7' + onlyDig.slice(1);
      }
      if (onlyDig.length === 10 && onlyDig.charAt(0) === '9') {
        return '+7' + onlyDig;
      }
      return null;
    }

    function extractClientEmail(val) {
      if (!val || typeof val !== 'string') return null;
      var m = val.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
      return m ? m[0].toLowerCase() : null;
    }

    function extractClientName(val) {
      if (!val || typeof val !== 'string') return null;
      var cl = val.trim();
      var stopWords = [
        'отладчик', 'тестер', 'тестировщик', 'клиент', 'посетитель', 'пользователь',
        'заказчик', 'мастер', 'директор', 'менеджер', 'хочу', 'могу', 'буду', 'ищу',
        'прошу', 'думаю', 'не', 'уже', 'тоже', 'очень', 'просто', 'только', 'сейчас',
        'тут', 'здесь', 'привет', 'здравствуйте', 'добрый', 'день', 'вечер', 'утро'
      ];

      // 1. «меня зовут [Имя] [Фамилия]» или «мое имя [Имя]»
      var m1 = cl.match(/(?:меня\s+зовут|мое\s+имя|моё\s+имя|зовут\s+меня|зовут)\s+([А-ЯЁа-яё]{2,20})(?:\s+([А-ЯЁа-яё]{2,20}))?/i);
      if (m1 && m1[1]) {
        var raw1 = m1[1].trim();
        if (stopWords.indexOf(raw1.toLowerCase()) === -1) {
          var first1 = raw1.charAt(0).toUpperCase() + raw1.slice(1).toLowerCase();
          if (m1[2] && stopWords.indexOf(m1[2].toLowerCase()) === -1) {
            var last1 = m1[2].trim().charAt(0).toUpperCase() + m1[2].trim().slice(1).toLowerCase();
            return first1 + ' ' + last1;
          }
          return first1;
        }
      }

      // 2. «я [Имя]» или «это [Имя]»
      var m2 = cl.match(/(?:^|[.!?\n]\s*)(?:я|это)\s+([А-ЯЁа-яё]{2,20})(?:\s+([А-ЯЁа-яё]{2,20}))?(?:[,\.\s]|$)/i);
      if (m2 && m2[1]) {
        var raw2 = m2[1].trim();
        if (stopWords.indexOf(raw2.toLowerCase()) === -1) {
          var first2 = raw2.charAt(0).toUpperCase() + raw2.slice(1).toLowerCase();
          if (m2[2] && stopWords.indexOf(m2[2].toLowerCase()) === -1) {
            var last2 = m2[2].trim().charAt(0).toUpperCase() + m2[2].trim().slice(1).toLowerCase();
            return first2 + ' ' + last2;
          }
          return first2;
        }
      }

      // 3. «[Имя] я, ...» («антон я, мой номер...»)
      var m3 = cl.match(/(?:^|[.!?\n]\s*)([А-ЯЁа-яё]{2,20})\s+я(?:[,\.\s]|$)/i);
      if (m3 && m3[1]) {
        var raw3 = m3[1].trim();
        if (stopWords.indexOf(raw3.toLowerCase()) === -1) {
          return raw3.charAt(0).toUpperCase() + raw3.slice(1).toLowerCase();
        }
      }

      // 4. «[Имя], [номер]» или «[Имя], мой номер / телефон ...»
      var m4 = cl.match(/(?:^|[.!?\n]\s*)([А-ЯЁа-яё]{2,20})[,\s:]+(?:мой\s+номер|мой\s+телефон|мои\s+контакты|тел|телефон|номер|phone)?\s*[:—\-]?\s*(?:\+?7|8|\+?[1-9]\d{1,3})/i);
      if (m4 && m4[1]) {
        var raw4 = m4[1].trim();
        if (stopWords.indexOf(raw4.toLowerCase()) === -1) {
          return raw4.charAt(0).toUpperCase() + raw4.slice(1).toLowerCase();
        }
      }

      return null;
    }

    function handleUserSubmit() {
      var text = inputEl.value.trim();
      if (!text && !pendingAttachment) return;

      var currentAttachment = pendingAttachment ? pendingAttachment.url : undefined;
      var currentAttachmentType = pendingAttachment ? pendingAttachment.mimeType : undefined;

      pendingAttachment = null;
      if (fileInput) fileInput.value = '';
      renderAttachmentPreview(null);

      inputEl.value = '';
      adjustInputHeight();
      lastDraft = '';

      if (text) {
        sentBatchTexts[text] = true;
        var parsedPhone = extractClientPhone(text);
        if (parsedPhone) {
          safeStorage.setItem(STORAGE_KEY_LEAD_PHONE, parsedPhone);
        }
        var parsedEmail = extractClientEmail(text);
        if (parsedEmail) {
          safeStorage.setItem(STORAGE_KEY_LEAD_EMAIL, parsedEmail);
        }
        if (parsedPhone || parsedEmail) {
          fireYandexGoal('lead');
        }
        var parsedName = extractClientName(text);
        if (parsedName && !safeStorage.getItem(STORAGE_KEY_LEAD_NAME)) {
          safeStorage.setItem(STORAGE_KEY_LEAD_NAME, parsedName);
        }
      }

      saveAndRenderMessage(text, true, currentAttachment, currentAttachmentType);

      if (currentAttachment) {
        clearTimeout(sendTimer);
        showTypingIndicator(true, t('typingText'));
        executeSendMessage(text, false, currentAttachment, currentAttachmentType, 0);
      } else {
        if (isBotResponding) {
          pendingQueueWhileReplying.push(text);
        } else {
          messageBuffer.push(text);
          clearTimeout(sendTimer);
          showTypingIndicator(true, t('typingText'));
          sendTimer = setTimeout(flushMessageBuffer, BUFFER_WAIT_MS);
        }
      }
    }

    async function executeSendMessage(fullText, isDraft, attachment, attachmentType, retryCount) {
      retryCount = retryCount || 0;
      var MAX_RETRIES = 3;
      var retryScheduled = false;

      if (!isDraft) {
        isBotResponding = true;
        showTypingIndicator(true, t('typingText'));
      }
      try {
        var detectedPhone = extractClientPhone(fullText);
        var detectedEmail = extractClientEmail(fullText);
        var detectedName = extractClientName(fullText);
        if (detectedPhone && !safeStorage.getItem(STORAGE_KEY_LEAD_PHONE)) {
          safeStorage.setItem(STORAGE_KEY_LEAD_PHONE, detectedPhone);
        }
        if (detectedEmail && !safeStorage.getItem(STORAGE_KEY_LEAD_EMAIL)) {
          safeStorage.setItem(STORAGE_KEY_LEAD_EMAIL, detectedEmail);
        }
        if (detectedName && !safeStorage.getItem(STORAGE_KEY_LEAD_NAME)) {
          safeStorage.setItem(STORAGE_KEY_LEAD_NAME, detectedName);
        }

        var storedPhone = safeStorage.getItem(STORAGE_KEY_LEAD_PHONE) || detectedPhone || undefined;
        var storedEmail = safeStorage.getItem(STORAGE_KEY_LEAD_EMAIL) || detectedEmail || undefined;
        var storedName = safeStorage.getItem(STORAGE_KEY_LEAD_NAME) || detectedName || undefined;

        var pageMeta = getPageMetadata();
        var payload = {
          visitorId: visitorId,
          sessionId: sessionId,
          text: fullText || '',
          senderPhone: storedPhone,
          senderEmail: storedEmail,
          senderName: storedName,
          attachment: attachment || undefined,
          attachmentType: attachmentType || undefined,
          pageUrl: pageMeta.pageUrl,
          pageTitle: pageMeta.pageTitle || undefined,
          pathname: pageMeta.pathname || undefined,
          referrer: pageMeta.referrer || undefined,
          utmTags: utmTags,
          clickIds: clickIds,
          analytics: {
            ymUid: ymUid || undefined,
            yandexuid: yandexuid || undefined,
            ymD: ymD || undefined,
            yabsSid: yabsSid || undefined,
            gaId: gaId || undefined,
            gaGid: gaGid || undefined,
            fbId: fbId || undefined,
            tmrLvid: tmrLvid || undefined,
            vkUid: vkUid || undefined,
          },
          deviceFingerprint: dfp.fingerprint,
          deviceInfo: {
            screen: dfp.screen,
            timezone: dfp.timezone,
            timezoneOffset: dfp.timezoneOffset,
            language: dfp.language,
            platform: dfp.platform,
            cpuCores: dfp.cpuCores,
            deviceMemory: dfp.deviceMemory,
            maxTouchPoints: dfp.maxTouchPoints,
            canvasHash: dfp.canvasHash,
            gpuRenderer: dfp.gpuRenderer,
          },
          visitCount: visitCount,
          pageHistory: pageHistory,
          coords: clientGpsCoords || undefined,
          isDraft: Boolean(isDraft),
        };

        var controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
        var timeoutId = controller ? setTimeout(function () {
          try { controller.abort(new Error('timeout_55s')); } catch (_) { controller.abort(); }
        }, 55000) : null;

        var res = await fetch(apiUrl + '/api/v1/public/chat/message/' + channelAccountId, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller ? controller.signal : undefined,
        });

        if (timeoutId) clearTimeout(timeoutId);

        showTypingIndicator(false);

        if (isDraft) return;

        if (res.status === 404 || res.status === 403 || res.status === 410) {
          destroyWidget('Account terminated during message send: HTTP ' + res.status, true);
          return;
        }

        if (res.ok) {
          hideNetworkStatus();
          fireYandexGoal('chat');
          var json = await res.json();
          var result = json && json.data;
          if (result && Array.isArray(result.replies) && result.replies.length > 0) {
            for (var i = 0; i < result.replies.length; i++) {
              var replyText = result.replies[i];
              if (
                replyText.indexOf('Сделка автоматически переведена') !== -1 ||
                replyText.indexOf('Получены контактные данные') !== -1 ||
                replyText.indexOf('Создан лид') !== -1 ||
                replyText.indexOf('Лид создан') !== -1 ||
                replyText.indexOf('Лид №') === 0 ||
                replyText.indexOf('Сделка автоматически закрыта') !== -1
              ) {
                continue;
              }
              var typingDelay = Math.min(Math.max(Math.round(replyText.length * 3), 100), 350);

              showTypingIndicator(true, t('typingText'));
              await new Promise(function (resolve) { setTimeout(resolve, typingDelay); });
              showTypingIndicator(false);

              saveAndRenderMessage(replyText, false);
              if (i < result.replies.length - 1) {
                await new Promise(function (resolve) { setTimeout(resolve, 150); });
              }
            }
          } else if (result && result.status === 'operator_needed') {
            saveAndRenderMessage(t('operatorNeededMsg'), false);
          }
        } else {
          throw new Error('HTTP ' + res.status);
        }
      } catch (e) {
        console.error('[GetVoxly] Message delivery failed:', e);
        sendTelemetry('message_send_failed', e && (e.message || String(e)));
        showTypingIndicator(false);
        if (!isDraft) {
          if (retryCount < MAX_RETRIES) {
            retryScheduled = true;
            var delays = [3000, 6000, 10000];
            var delayMs = delays[retryCount] || 5000;
            var seconds = Math.round(delayMs / 1000);
            showNetworkStatus(t('networkRetryCountdown', { sec: seconds }), false);
            setTimeout(function () {
              executeSendMessage(fullText, isDraft, attachment, attachmentType, retryCount + 1);
            }, delayMs);
            return;
          } else {
            showNetworkStatus(t('networkFailed'), true, function () {
              showNetworkStatus(t('networkSending'), false);
              executeSendMessage(fullText, false, attachment, attachmentType, 0);
            });
          }
        }
      } finally {
        if (!isDraft && !retryScheduled) {
          isBotResponding = false;
          showTypingIndicator(false);

          if (pendingQueueWhileReplying.length > 0) {
            messageBuffer = pendingQueueWhileReplying.slice();
            pendingQueueWhileReplying = [];
            clearTimeout(sendTimer);
            showTypingIndicator(true, t('typingText'));
            sendTimer = setTimeout(flushMessageBuffer, 1500);
          }
        }
      }
    }

    if (sendBtn) {
      sendBtn.addEventListener('click', handleUserSubmit);
    }

    lastDraft = '';
    sentDrafts = {};

    if (inputEl) {
      adjustInputHeight();

      inputEl.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          handleUserSubmit();
        }
      });

      inputEl.addEventListener('input', function (e) {
        adjustInputHeight();

        if (messageBuffer.length > 0 && !isBotResponding) {
          clearTimeout(sendTimer);
          showTypingIndicator(true, t('typingText'));
          sendTimer = setTimeout(flushMessageBuffer, BUFFER_WAIT_MS);
        }

        var current = e.target.value.trim();
        if (current.length > 3) {
          lastDraft = current;
        }
      });

      inputEl.addEventListener('paste', function () {
        setTimeout(adjustInputHeight, 0);
      });
    }

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('beforeunload', function () {
        if (lastDraft.length > 3 && !sentDrafts[lastDraft]) {
          sentDrafts[lastDraft] = true;
          var pageMeta = getPageMetadata();
          var payload = JSON.stringify({
            visitorId: visitorId,
            text: lastDraft,
            pageUrl: pageMeta.pageUrl,
            pageTitle: pageMeta.pageTitle || undefined,
            pathname: pageMeta.pathname || undefined,
            referrer: pageMeta.referrer || undefined,
            utmTags: utmTags,
            clickIds: clickIds,
            analytics: {
              ymUid: ymUid || undefined,
              yandexuid: yandexuid || undefined,
              gaId: gaId || undefined,
              fbId: fbId || undefined,
              tmrLvid: tmrLvid || undefined,
            },
            deviceFingerprint: dfp.fingerprint,
            deviceInfo: {
              screen: dfp.screen,
              timezone: dfp.timezone,
              language: dfp.language,
              platform: dfp.platform,
            },
            visitCount: visitCount,
            pageHistory: pageHistory,
            isDraft: true,
          });

          if (navigator.sendBeacon) {
            navigator.sendBeacon(apiUrl + '/api/v1/public/chat/message/' + channelAccountId, new Blob([payload], { type: 'application/json' }));
          }
        }
      });
    }
  }

  // 6. Отказоустойчивый загрузчик (Bootloader)
  var bootAttempts = 0;
  function boot() {
    try {
      if (window.__getvoxly_mounted__ || window.__getvoxly_disabled__ || document.getElementById('getvoxly-bubble')) {
        return;
      }

      var accountId = getChannelAccountId();
      if (!accountId) {
        bootAttempts++;
        if (bootAttempts < 50) {
          if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', boot, { once: true });
          } else {
            setTimeout(boot, 100);
          }
        } else {
          sendTelemetry('accountId_not_found', 'attempts_exhausted');
          console.warn('[GetVoxly] Webchat script is missing data-account-id or data-channel-id attribute.');
        }
        return;
      }

      if (safeSessionStorage.getItem('getvoxly_disabled_' + accountId) === 'true') {
        window.__getvoxly_disabled__ = true;
        return;
      }

      if (!document.body) {
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', boot, { once: true });
        } else {
          setTimeout(boot, 30);
        }
        return;
      }

      window.__getvoxly_mounted__ = true;
      mount(accountId);
    } catch (err) {
      sendTelemetry('boot_exception', err && err.message);
      console.error('[GetVoxly] Boot error:', err);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();
