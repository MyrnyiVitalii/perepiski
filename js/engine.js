// «Двигатель» истории: где мы сейчас, что запомнено, доверие, откат назад.

const MAX_SNAPSHOTS = 400;
const clamp = (n) => Math.max(0, Math.min(10, n));

// Короткий кусочек сообщения для цитат и закрепа
export function snippet(it) {
  if (!it) return '';
  if (it.kind === 'photo') return '🖼 ' + (it.text || 'Фото');
  if (it.kind === 'video') return '🎬 ' + (it.text || 'Видео');
  if (it.kind === 'audio') return '🎤 ' + (it.text || 'Голосовое сообщение');
  if (it.kind === 'sticker') return 'Стикер';
  if (it.kind === 'deleted' || it.vanish) return 'Сообщение удалено';
  const s = (it.text || '').replace(/\|\|/g, '').replace(/\*\*|__|~~/g, '').replace(/\s+/g, ' ');
  return s.length > 60 ? s.slice(0, 57) + '…' : s;
}

export function nowTime() {
  const d = new Date();
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

export class Engine {
  constructor(story, saved, carry = null) {
    this.story = story;
    this.carry = carry; // доверие и «запомненное» из прошлой серии
    if (saved && saved.state && story.scenes[saved.state.scene]) {
      this.state = saved.state;
      this.snapshots = saved.snapshots || [];
    } else {
      this.reset();
    }
  }

  freshState() {
    const trust = {};
    for (const name of this.story.charOrder) trust[name] = this.story.characters[name].trust;
    let flags = {};
    if (this.carry) {
      for (const [name, v] of Object.entries(this.carry.trust || {})) if (name in trust) trust[name] = v;
      flags = { ...(this.carry.flags || {}) };
    }
    return {
      scene: this.story.sceneOrder[0], index: 0,
      flags, trust, time: '', nextTyping: null, bg: '', room: null,
      log: [], atChoice: false, ended: null, seq: 0, myReact: {},
    };
  }

  reset() {
    this.state = this.freshState();
    this.snapshots = [];
  }

  serialize() {
    return { state: this.state, snapshots: this.snapshots };
  }

  isMe(who) {
    return who === 'Я' || who === this.story.me;
  }

  current() {
    const sc = this.story.scenes[this.state.scene];
    return sc ? sc.items[this.state.index] : null;
  }

  currentChoice() {
    const n = this.current();
    return this.state.atChoice && n && n.t === 'choice' ? n : null;
  }

  pushSnap() {
    const s = this.state;
    this.snapshots.push({
      scene: s.scene, index: s.index, flags: { ...s.flags }, trust: { ...s.trust },
      time: s.time, nextTyping: s.nextTyping, logLen: s.log.length,
      atChoice: s.atChoice, ended: s.ended, seq: s.seq, bg: s.bg || '', room: s.room || null, pinned: s.pinned ?? null,
      composing: s.composing ?? null, call: s.call || null, dark: !!s.dark,
    });
    if (this.snapshots.length > MAX_SNAPSHOTS) this.snapshots.shift();
  }

  restore(snap) {
    const s = this.state;
    Object.assign(s, {
      scene: snap.scene, index: snap.index, flags: { ...snap.flags }, trust: { ...snap.trust },
      time: snap.time, nextTyping: snap.nextTyping, atChoice: snap.atChoice, ended: snap.ended, seq: snap.seq,
      bg: snap.bg || '', room: snap.room || null, pinned: snap.pinned ?? null, composing: snap.composing ?? null, call: snap.call || null, dark: !!snap.dark,
    });
    s.log.length = snap.logLen;
    // После отката номера сообщений выдаются заново. Убираем то, что было привязано к откатанным сообщениям:
    // открытые спойлеры и скрытые фото, мои реакции, ответы и закреп – иначе они «прилипали» к новым сообщениям (06.12.2026)
    const maxId = s.seq;
    for (const key of ['myReact', 'myReply']) {
      if (s[key]) for (const id of Object.keys(s[key])) if (+id > maxId) delete s[key][id];
    }
    if (s.opened) for (const k of Object.keys(s.opened)) if (parseInt(k, 10) > maxId) delete s.opened[k];
    if (s.myPin && s.myPin > maxId) delete s.myPin;
  }

  backOne() {
    const snap = this.snapshots.pop();
    if (!snap) return false;
    this.restore(snap);
    return true;
  }

  backChoice() {
    for (let i = this.snapshots.length - 1; i >= 0; i--) {
      if (this.snapshots[i].atChoice) {
        const snap = this.snapshots[i];
        this.snapshots.length = i;
        this.restore(snap);
        return true;
      }
    }
    return false;
  }

  evalCond(c) {
    if (c.type === 'flag') return !!this.state.flags[c.name] !== c.neg;
    const v = this.state.trust[c.who] ?? 5;
    switch (c.op) {
      case '>=': return v >= c.value;
      case '<=': return v <= c.value;
      case '>': return v > c.value;
      case '<': return v < c.value;
      default: return v === c.value;
    }
  }

  goto(key) {
    this.state.scene = key;
    this.state.index = 0;
  }

  nextScene() {
    const order = this.story.sceneOrder;
    const i = order.indexOf(this.state.scene);
    if (i < 0 || i + 1 >= order.length) return false;
    this.goto(order[i + 1]);
    return true;
  }

  applyTrust(who, delta, ctx) {
    this.state.trust[who] = clamp((this.state.trust[who] ?? 5) + delta);
    ctx.toasts.push({ who, delta });
  }

  // Последнее сообщение в ленте (от кого-то конкретного или вообще)
  lastMsg(who, strict = false) {
    const log = this.state.log;
    const name = who && this.isMe(who) ? this.story.me : who;
    for (let i = log.length - 1; i >= 0; i--) {
      const it = log[i];
      if (it.t !== 'msg') continue;
      if (!name && !strict) return it;
      if (it.who === name) return it;
    }
    return null;
  }

  makeItem(fields) {
    this.state.seq += 1;
    const it = { id: this.state.seq, time: this.state.time || nowTime(), ...fields };
    // сообщение личного чата ([чат Имя]) помнит, в каком чате оно написано
    if (this.state.room) it.room = this.state.room.title;
    return it;
  }

  // Обработка одной строки сцены. Возвращает: 'next', 'jumped', 'choice' или готовый элемент для ленты
  process(node, ctx) {
    const s = this.state;
    switch (node.t) {
      case 'time': s.time = node.value; return 'next';
      case 'typing': s.nextTyping = node.sec; return 'next';
      case 'sound': ctx.sounds.push(node.name); return 'next';
      case 'effect': ctx.effects.push(node.name); return 'next';
      case 'vibrate': ctx.vibro.push(node.pattern); return 'next';
      case 'bg': s.bg = node.file; ctx.bgChanged = true; return 'next';
      case 'room': s.room = node.title ? { title: node.title, sub: node.sub || '' } : null; ctx.roomChanged = true; return 'next';
      case 'call': s.call = { name: node.name, number: node.number }; return 'next';
      case 'transition': ctx.transition = node.text; return 'next';
      // Очистка ленты: метка в журнале, всё до неё больше не рисуется (откат назад её убирает)
      case 'clear': s.log.push(this.makeItem({ t: 'clear' })); s.pinned = null; ctx.cleared = true; return 'next';
      case 'react': {
        // реакция ставится на последнее сообщение в ленте
        let target = null;
        for (let i = s.log.length - 1; i >= 0; i--) if (s.log[i].t === 'msg') { target = s.log[i].id; break; }
        if (target == null) return 'next';
        return this.makeItem({ t: 'react', who: node.who, emoji: node.emoji, target });
      }
      case 'pin': {
        const target = this.lastMsg(node.who);
        if (!target) return 'next';
        s.pinned = target.id;
        const who = node.who || '';
        return this.makeItem({ t: 'system', text: (who ? `📌 ${who} закрепил(а) «` : '📌 Закреплено «') + snippet(target) + '»' });
      }
      case 'unpin': s.pinned = null; return 'next';
      case 'edit': {
        // герой исправляет своё последнее сообщение – новый текст появляется отдельным тапом
        const target = this.lastMsg(node.who, true);
        if (!target) return 'next';
        return this.makeItem({ t: 'edit', who: node.who, target: target.id, text: node.text });
      }
      case 'trust': this.applyTrust(node.who, node.delta, ctx); return 'next';
      case 'flag':
        if (node.on) s.flags[node.name] = true; else delete s.flags[node.name];
        return 'next';
      case 'jump':
        if (node.cond && !this.evalCond(node.cond)) return 'next';
        this.goto(node.target);
        return 'jumped';
      case 'cond':
        if (!this.evalCond(node.cond)) return 'next';
        return this.process(node.node, ctx);
      case 'choice':
        return 'choice';
      case 'date':
        return this.makeItem({ t: 'date', text: node.text });
      case 'system':
        return this.makeItem({ t: 'system', text: node.text });
      case 'author':
        return this.makeItem({ t: 'author', text: node.text });
      case 'voice':
        return this.makeItem({ t: 'voice', label: node.label, file: node.file, text: node.text });
      case 'end':
        s.ended = node.title || '';
        return this.makeItem({ t: 'end', title: node.title || '' });
      case 'msg': {
        const me = this.isMe(node.who);
        const item = this.makeItem({
          t: 'msg', who: me ? this.story.me : node.who, me,
          kind: node.kind, text: node.text, file: node.file, line: node.line,
        });
        if (node.forwarded) item.forwarded = node.forwarded;
        if (node.hidden) item.hidden = node.hidden;
        if (node.edited) item.edited = true;
        if (node.vanish) item.vanish = node.vanish;
        if (node.replyTo) {
          const r = this.lastMsg(node.replyTo === 'Я' ? this.story.me : node.replyTo);
          if (r) item.reply = r.id;
        }
        // «печатает…» только там, где в истории стоит [печатает N]; сами сообщения без задержки
        if (!me && s.nextTyping != null) {
          ctx.typing = s.nextTyping;
          ctx.typingWho = node.who;
        }
        s.nextTyping = null;
        return item;
      }
      default:
        return 'next';
    }
  }

  // Один тап: выполнить команды до следующего видимого сообщения
  step() {
    const s = this.state;
    if (s.ended !== null || s.atChoice) return null;
    this.pushSnap();
    const ctx = { effects: [], sounds: [], toasts: [], vibro: [], typing: 0, typingWho: '', item: null, choice: false, bgChanged: false };
    for (let guard = 0; guard < 20000; guard++) {
      const node = this.current();
      if (!node) {
        if (this.nextScene()) continue;
        s.ended = '';
        ctx.item = this.makeItem({ t: 'end', title: '' });
        s.log.push(ctx.item);
        return ctx;
      }
      const r = this.process(node, ctx);
      if (r === 'jumped') continue;
      if (r === 'choice') {
        // Видимых изменений нет, поэтому этот шаг не нужно запоминать для отката
        this.snapshots.pop();
        s.atChoice = true;
        ctx.choice = true;
        return ctx;
      }
      s.index += 1;
      if (r !== 'next') {
        ctx.item = r;
        s.log.push(r);
        // Если сразу после сообщения идёт выбор, кнопки появляются без лишнего тапа
        const nx = this.current();
        if (s.ended === null && nx && nx.t === 'choice') {
          s.atChoice = true;
          ctx.choice = true;
        }
        return ctx;
      }
    }
    throw new Error('История зациклилась: проверьте переходы «->»');
  }

  // Нажата кнопка выбора
  // typed – то, что Ира напечатала сама (если печатала вручную); уходит в чат вместо текста из истории
  choose(i, typed) {
    const node = this.currentChoice();
    if (!node) return null;
    const opt = node.options[i];
    this.pushSnap();
    const ctx = { effects: [], sounds: [...(opt.sounds || [])], toasts: [], vibro: [], item: null, bgChanged: false };
    ctx.items = [];
    if (opt.msgs && opt.msgs.length && !(typed && typed.trim())) {
      // несколько строк «текст:» – несколько сообщений подряд (и фото, и спойлеры)
      for (const n of opt.msgs) {
        const it = this.makeItem({ t: 'msg', who: this.story.me, me: true, kind: n.kind, text: n.text, file: n.file, line: n.line });
        if (n.hidden) it.hidden = n.hidden;
        this.state.log.push(it);
        ctx.items.push(it);
      }
      ctx.item = ctx.items[0];
    } else {
      const text = typed && typed.trim() ? typed.trim() : opt.text;
      if (text) {
        ctx.item = this.makeItem({ t: 'msg', who: this.story.me, me: true, kind: 'text', text, file: '' });
        this.state.log.push(ctx.item);
        ctx.items.push(ctx.item);
      }
    }
    for (const tr of opt.trust) this.applyTrust(tr.who, tr.delta, ctx);
    for (const f of opt.flags) this.state.flags[f] = true;
    this.state.atChoice = false;
    this.state.call = null;
    this.goto(opt.target);
    return ctx;
  }
}
