/**
 * The page a waiter's phone gets when its browser opens the main phone's address. It uses the same API as the app's own
 * waiter screens. Everything is in this one page, because the shop's Wi-Fi may have no internet. Names from the shop are
 * only ever set as text, never as HTML.
 */
export const WAITER_PAGE = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; form-action 'none'; base-uri 'none'">
<title>Waiter</title>
<style>
* { box-sizing: border-box; } body { margin: 0; font: 16px/1.4 system-ui, sans-serif; background: #f5f5f5; color: #1a1a1a; }
header { position: sticky; top: 0; z-index: 1; display: flex; gap: 8px; align-items: center; background: #c62828; color: #fff; padding: 10px 12px; }
header h1 { flex: 1; font-size: 18px; margin: 0; } main { padding: 12px; max-width: 720px; margin: auto; padding-bottom: 96px; }
button, input { font: inherit; min-height: 46px; border-radius: 10px; border: 1px solid #ccc; padding: 8px 14px; background: #fff; color: inherit; }
button.main { background: #c62828; border-color: #c62828; color: #fff; font-weight: 700; width: 100%; } button:disabled { opacity: .5; }
header button { background: transparent; color: #fff; border-color: #fff8; min-height: 40px; } input { width: 100%; }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(104px, 1fr)); gap: 10px; }
.table { min-height: 84px; font-size: 20px; font-weight: 700; } .table small { display: block; font-size: 12px; font-weight: 400; } .busy { background: #fdecec; border-color: #c62828; }
.chips { display: flex; gap: 8px; overflow-x: auto; margin: 10px 0; } .chips button { white-space: nowrap; border-radius: 23px; } .on { background: #c62828; color: #fff; border-color: #c62828; }
.item { display: flex; gap: 8px; align-items: center; background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; }
.item > div { flex: 1; min-width: 0; } .item small { color: #666; display: block; } .item button { min-width: 46px; } .card { background: #fff; border: 1px solid #ddd; border-radius: 12px; padding: 12px; margin-bottom: 12px; }
h2 { font-size: 16px; margin: 0 0 8px; } .error { color: #c62828; background: #fdecec; border-radius: 10px; padding: 10px; margin-bottom: 10px; } .error:empty { display: none; }
label { display: block; font-weight: 600; margin: 10px 0 4px; }
</style></head><body>
<header><button id="back" hidden>Back</button><h1 id="title">Waiter</h1><button id="out" hidden>Sign out</button></header>
<main><div id="error" class="error" role="alert"></div><div id="page"></div></main>
<script>
'use strict';
var page = document.getElementById('page'), errorBox = document.getElementById('error'), back = document.getElementById('back'), out = document.getElementById('out');
var pin = '', menu = null, drafts = {}, shown = 0, timer = 0;
try { pin = localStorage.getItem('pin') || ''; } catch (e) {}
function keepPin(value) { pin = value; try { if (value) localStorage.setItem('pin', value); else localStorage.removeItem('pin'); } catch (e) {} }
function make(tag, props, children) {
  var node = document.createElement(tag);
  Object.keys(props || {}).forEach(function (k) { node[k] = props[k]; });
  (children || []).forEach(function (c) { if (c) node.append(c); });
  return node;
}
function amount(n) { return String(Math.round(n * 1000) / 1000); }
function money(n) { return Number(n).toFixed(2); }
function fail(e) { errorBox.textContent = e ? e.message : ''; if (e) window.scrollTo(0, 0); }
function call(method, path, body) {
  return fetch(path, { method: method, headers: { Authorization: 'Bearer ' + pin, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .catch(function () { throw new Error('Cannot reach the main POS. Check the Wi-Fi, and that MariaPoS is open there.'); })
    .then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (data) {
        if (r.ok) return data;
        var problem = new Error(data.error || 'The main POS had a problem. Try again.');
        problem.status = r.status;
        throw problem;
      });
    });
}
/** Starts a page. The returned function tells whether it is still the one on screen. */
function open(title, goBack) {
  var id = ++shown;
  clearInterval(timer);
  fail(null);
  document.getElementById('title').textContent = title;
  back.hidden = !goBack; back.onclick = goBack || null; out.hidden = !pin;
  page.replaceChildren();
  return function () { return id === shown; };
}
function refused(e) { if (e.status === 401) { keepPin(''); signIn(); } fail(e); }
out.onclick = function () { keepPin(''); menu = null; signIn(); };

function signIn() {
  open('Waiter');
  var field = make('input', { id: 'pin', inputMode: 'numeric', autocomplete: 'off', maxLength: 6 });
  var go = make('button', { className: 'main', textContent: 'Connect', onclick: function () {
    keepPin(field.value.trim()); go.disabled = true;
    call('GET', '/api/tables').then(tables, function (e) { keepPin(''); go.disabled = false; fail(e); });
  } });
  page.append(make('div', { className: 'card' }, [make('label', { htmlFor: 'pin', textContent: 'PIN shown on the main POS' }), field, make('p'), go]));
}

function tables() {
  var here = open('Tables');
  var grid = make('div', { className: 'grid' });
  page.append(grid);
  function load() {
    call('GET', '/api/tables').then(function (data) {
      if (!here()) return;
      fail(null);
      grid.replaceChildren.apply(grid, data.tables.map(function (t) {
        var busy = t.status === 'occupied';
        return make('button', { className: 'table' + (busy ? ' busy' : ''), onclick: function () { order(t); } },
          [String(t.number), make('small', { textContent: busy ? t.activeItemCount + ' item(s), ' + money(t.activeTotal) : 'Free' })]);
      }));
    }).catch(function (e) { if (here()) refused(e); });
  }
  load();
  timer = setInterval(load, 10000);
}

function newId() { return Date.now().toString(36) + '-' + Array.from(crypto.getRandomValues(new Uint32Array(3))).map(function (n) { return n.toString(36); }).join(''); }

function order(table) {
  var here = open('Table ' + table.number, tables);
  var draft = drafts[table.id] || (drafts[table.id] = { id: newId(), lines: [] });
  var search = '', category = '', sending = false;
  var mine = make('div'), before = make('div'), chips = make('div', { className: 'chips' }), list = make('div');
  var box = make('input', { placeholder: 'Search', oninput: function () { search = box.value.trim().toLowerCase(); showMenu(); } });
  page.append(mine, before, box, chips, list);
  // A changed order is a new one. The same one sent again keeps its id, so it never arrives twice.
  function changed() { draft.id = newId(); showMine(); }
  function add(item) {
    if (sending) return;
    var quantity = 1;
    if (item.unit) {
      quantity = Number((prompt(item.name + ': how much (' + item.unit + ')?') || '').replace(',', '.'));
      if (!(quantity > 0)) return;
    }
    var line = draft.lines.find(function (l) { return l.item.id === item.id && !l.note; });
    if (line) line.quantity = Math.round((line.quantity + quantity) * 1000) / 1000; else draft.lines.push({ item: item, quantity: quantity, note: '' });
    changed();
  }
  function showMine() {
    mine.replaceChildren();
    if (!draft.lines.length) return;
    var send = make('button', { className: 'main', textContent: sending ? 'Sending…' : 'Send to the main POS', disabled: sending, onclick: function () {
      sending = true; showMine();
      call('POST', '/api/tables/' + table.id + '/order', { requestId: draft.id, items: draft.lines.map(function (l) { return { productId: l.item.id, quantity: l.quantity, note: l.note.trim() }; }) })
        .then(function () { delete drafts[table.id]; if (here()) tables(); }, function (e) { sending = false; if (here()) { showMine(); refused(e); } });
    } });
    mine.append(make('div', { className: 'card' }, [make('h2', { textContent: 'New order' })].concat(draft.lines.map(function (l) {
      function step(by) { l.quantity += by; if (l.quantity <= 0) draft.lines.splice(draft.lines.indexOf(l), 1); changed(); }
      return make('div', { className: 'item' }, [
        make('div', {}, [amount(l.quantity) + (l.item.unit ? ' ' + l.item.unit : '') + ' x ' + l.item.name, l.note ? make('small', { textContent: l.note }) : null]),
        make('button', { textContent: 'Note', disabled: sending, onclick: function () { var note = prompt('Note for the kitchen', l.note); if (note !== null) { l.note = note.slice(0, 120); changed(); } } }),
        make('button', { textContent: l.item.unit ? '×' : '−', disabled: sending, ariaLabel: 'Less', onclick: function () { step(l.item.unit ? -l.quantity : -1); } }),
        l.item.unit ? null : make('button', { textContent: '+', disabled: sending, ariaLabel: 'More', onclick: function () { step(1); } })
      ]);
    }), [send])));
  }
  function showMenu() {
    if (!menu) return;
    chips.replaceChildren.apply(chips, [{ id: '', label: 'All' }].concat(menu.categories).map(function (c) {
      return make('button', { textContent: c.label, className: c.id === category ? 'on' : '', onclick: function () { category = c.id; showMenu(); } });
    }));
    list.replaceChildren.apply(list, menu.items.filter(function (i) { return (!category || i.category === category) && i.name.toLowerCase().includes(search); }).map(function (i) {
      return make('div', { className: 'item' }, [
        make('div', {}, [i.name, make('small', { textContent: money(i.price) + (i.unit ? ' per ' + i.unit : '') + (i.inStock ? '' : ' • Out of stock') })]),
        make('button', { textContent: 'Add', ariaLabel: 'Add ' + i.name, disabled: !i.inStock, onclick: function () { add(i); } })
      ]);
    }));
  }
  showMine(); showMenu();
  Promise.all([call('GET', '/api/tables/' + table.id), call('GET', '/api/menu')]).then(function (answers) {
    if (!here()) return;
    menu = answers[1]; showMenu();
    if (answers[0].items.length) before.append(make('div', { className: 'card' }, [make('h2', { textContent: 'Already ordered' })].concat(answers[0].items.map(function (i) {
      return make('div', { textContent: amount(i.quantity) + (i.unitLabel ? ' ' + i.unitLabel : '') + ' x ' + i.name });
    }))));
  }).catch(function (e) { if (here()) refused(e); });
}

if (pin) tables(); else signIn();
</script></body></html>`;
