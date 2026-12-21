/**
 * The chat button for other websites: <script async src="https://tickets.example.com/chat-widget.js"></script>
 * Draws a button in a shadow root and shows Tenzi's chat in an iframe (rfcs/0006-website-chat.md in Tenzi's source).
 * No dependencies, cookies or tracking. `TenziChat.open()` and `TenziChat.close()` work from the website's own code.
 */
;(function () {
  'use strict'
  var script = document.currentScript
  if (!script || !script.src || window.TenziChat) return
  var base = script.src.replace(/chat-widget\.js.*$/, '')
  var origin = new URL(base).origin
  var REMEMBER = 'tenzi-chat'
  var api = { open: function () {}, close: function () {} }
  window.TenziChat = api

  // Remembers only that this browser has chatted, so unread replies can show on the button.
  function hasChatted() {
    try {
      return localStorage.getItem(REMEMBER) === '1'
    } catch {
      return false
    }
  }
  function remember() {
    try {
      localStorage.setItem(REMEMBER, '1')
    } catch {}
  }

  var CSS =
    ':host{all:initial}' +
    '*{box-sizing:border-box}' +
    '.b{position:fixed;bottom:20px;width:52px;height:52px;padding:0;border:0;border-radius:50%;color:#fff;cursor:pointer;display:grid;place-items:center;z-index:2147483646;box-shadow:0 8px 24px -8px rgb(0 0 0/.3),0 2px 6px -2px rgb(0 0 0/.12)}' +
    '.b:focus-visible{outline:2px solid currentColor;outline-offset:-6px}' +
    '.b svg{width:28px;height:28px;display:block;fill:currentColor;fill-rule:evenodd}' +
    '.b[aria-expanded=true] svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}' +
    '.n{position:absolute;top:-2px;right:-2px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#dc2626;color:#fff;font:600 12px/20px system-ui,sans-serif;text-align:center}' +
    '.n[hidden]{display:none}' +
    '.f{position:fixed;bottom:84px;width:384px;height:min(600px,calc(100dvh - 104px));border:0;border-radius:12px;z-index:2147483647;color-scheme:normal;background:transparent;visibility:hidden;box-shadow:0 8px 24px -8px rgb(0 0 0/.3),0 0 0 1px rgb(127 127 127/.25)}' +
    '.f.on{visibility:visible}' +
    '.r{right:20px}.l{left:20px}' +
    '@media (max-width:480px),(max-height:480px){.f{inset:0;width:100%;height:100%;height:100dvh;border-radius:0;box-shadow:none}}' +
    '@media print{.b,.f{display:none}}'
  // The same drawing as app/components/ChatMark.vue.
  var ICON_OPEN =
    'M6 3h12a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-5.5l-4.3 3.7A.75.75 0 0 1 7 21.1V18H6a4 4 0 0 1-4-4V7a4 4 0 0 1 4-4ZM7.9 7.6h8.2a.9.9 0 0 1 0 1.8H7.9a.9.9 0 0 1 0-1.8ZM7.9 11.6h4.7a.9.9 0 0 1 0 1.8H7.9a.9.9 0 0 1 0-1.8Z'
  var ICON_CLOSE = 'M18 6 6 18M6 6l12 12'

  function start(config) {
    var host = document.createElement('div')
    host.setAttribute('data-tenzi-chat', '')
    var root = host.attachShadow({ mode: 'open' })
    // A constructed style sheet isn't blocked by a website's Content-Security-Policy; a <style> may be.
    try {
      var sheet = new CSSStyleSheet()
      sheet.replaceSync(CSS)
      root.adoptedStyleSheets = [sheet]
    } catch {
      var style = document.createElement('style')
      style.textContent = CSS
      root.appendChild(style)
    }
    var side = config.position === 'left' ? 'l' : 'r'

    var button = document.createElement('button')
    button.type = 'button'
    button.className = 'b ' + side
    button.style.background = config.color
    var svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    var icon = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    svg.setAttribute('viewBox', '0 0 24 24')
    svg.setAttribute('aria-hidden', 'true')
    svg.appendChild(icon)
    var count = document.createElement('span')
    count.className = 'n'
    count.hidden = true
    button.appendChild(svg)
    button.appendChild(count)
    root.appendChild(button)

    var frame = null
    var ready = false
    var isOpen = false
    var unread = 0

    function render() {
      icon.setAttribute('d', isOpen ? ICON_CLOSE : ICON_OPEN)
      count.hidden = isOpen || !unread
      count.textContent = unread > 9 ? '9+' : String(unread)
      button.setAttribute('aria-expanded', String(isOpen))
      button.setAttribute(
        'aria-label',
        isOpen ? 'Close chat' : 'Chat with support' + (unread ? ', ' + unread + ' unread' : ''),
      )
      if (frame) frame.className = 'f ' + side + (isOpen && ready ? ' on' : '')
    }
    function tell(message) {
      if (frame && ready) frame.contentWindow.postMessage({ tenzi: message, fullscreen: frame.offsetWidth >= innerWidth }, origin)
    }
    function load() {
      if (frame) return
      frame = document.createElement('iframe')
      frame.title = 'Chat with ' + config.name
      frame.src = base + 'embed/chat?theme=' + encodeURIComponent(config.theme)
      frame.allow = 'clipboard-write'
      root.insertBefore(frame, button)
      render()
    }
    function open() {
      isOpen = true
      load()
      render()
      if (ready) {
        tell('open')
        frame.focus()
      }
    }
    function close() {
      if (!isOpen) return
      isOpen = false
      render()
      tell('close')
      button.focus()
    }
    api.open = open
    api.close = close

    button.addEventListener('click', function () {
      if (isOpen) close()
      else open()
    })
    root.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') close()
    })
    window.addEventListener('message', function (event) {
      if (!frame || event.source !== frame.contentWindow || event.origin !== origin || !event.data) return
      var message = event.data.tenzi
      if (message === 'ready') {
        ready = true
        render()
        if (isOpen) {
          tell('open')
          frame.focus()
        }
      } else if (message === 'close') close()
      else if (message === 'chatted') remember()
      else if (message === 'unread') {
        unread = Math.max(0, Math.floor(Number(event.data.count)) || 0)
        render()
      }
    })

    render()
    document.body.appendChild(host)
    if (hasChatted()) {
      if (document.readyState === 'complete') setTimeout(load, 500)
      else
        window.addEventListener('load', function () {
          setTimeout(load, 500)
        })
    }
  }

  fetch(base + 'embed/config', { credentials: 'omit' })
    .then(function (response) {
      if (!response.ok) throw new Error(String(response.status))
      return response.json()
    })
    .then(function (config) {
      if (document.body) start(config)
      else
        document.addEventListener('DOMContentLoaded', function () {
          start(config)
        })
    })
    .catch(function () {
      // A website that isn't listed can't read the answer, so this is all the script can tell.
      console.warn('[Tenzi chat] No chat on this page: add ' + location.origin + ' under Settings > Website chat')
    })
})()
