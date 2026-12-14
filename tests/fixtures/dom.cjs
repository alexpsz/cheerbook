'use strict';
class Style extends Map {
  // Handle document edits and focus here. Each fixture supplies layout.
  setProperty(name, value) {
    this.set(name, value);
  }
  getPropertyValue(name) {
    return this.get(name) ?? '';
  }
  removeProperty(name) {
    this.delete(name);
  }
}
class Element extends EventTarget {
  constructor(tag, document) {
    super();
    Object.assign(this, {
      tag,
      ownerDocument: document,
      attributes: new Map(),
      dataset: {},
      style: new Style(),
      childNodes: [],
      parentNode: null,
      value: '',
      className: '',
    });
    const tokens = () => new Set(this.className.split(/\s+/).filter(Boolean)),
      toggle = (name, force) => {
        const names = tokens(),
          on = force === undefined ? !names.has(name) : Boolean(force);
        if (on) names.add(name);
        else names.delete(name);
        this.className = [...names].join(' ');
        return on;
      };
    this.classList = {
      contains: name => tokens().has(name),
      toggle,
      add: (...names) => names.forEach(name => toggle(name, true)),
      remove: (...names) => names.forEach(name => toggle(name, false)),
    };
    this.hidden = this.disabled = this.open = false;
    this.focused = this.removed = 0;
  }
  get href() {
    return this.getAttribute('href') ?? '';
  }
  set href(value) {
    this.setAttribute('href', value);
  }
  get children() {
    return this.childNodes.filter(node => node.tag !== '#text');
  }
  get firstChild() {
    return this.childNodes[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get isConnected() {
    return !!this.parentNode;
  }
  get textContent() {
    return this.tag === '#text' ? this.data : this.childNodes.map(child => child.textContent).join('');
  }
  set textContent(text) {
    this.replaceChildren(...(text === '' ? [] : [String(text)]));
  }
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
    if (name === 'hidden' || name === 'disabled') this[name] = true;
    if (name === 'class') this.className = String(value);
  }
  hasAttribute(name) {
    return this.attributes.has(name);
  }
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  removeAttribute(name) {
    this.attributes.delete(name);
  }
  append(...nodes) {
    for (const node of nodes)
      this.appendChild(typeof node === 'string' ? this.ownerDocument.createTextNode(node) : node);
  }
  appendChild(child) {
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }
  prepend(child) {
    child.parentNode = this;
    this.childNodes.unshift(child);
  }
  replaceChildren(...nodes) {
    for (const child of this.childNodes) child.parentNode = null;
    this.childNodes = [];
    this.append(...nodes);
  }
  remove() {
    if (this.contains(this.ownerDocument.activeElement)) this.ownerDocument.activeElement = this.ownerDocument.body;
    if (this.parentNode) this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
    this.removed++;
  }
  replaceWith(next) {
    const parent = this.parentNode;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1, next);
    next.parentNode = parent;
    this.parentNode = null;
  }
  contains(other) {
    for (let at = other; at; at = at.parentNode) if (at === this) return true;
    return false;
  }
  *descendants() {
    for (const child of this.children) {
      yield child;
      yield* child.descendants();
    }
  }
  matches(selector) {
    const attribute = /\[([\w-]+)\]$/.exec(selector);
    if (attribute)
      return this.hasAttribute(attribute[1]) && (!attribute.index || this.matches(selector.slice(0, attribute.index)));
    if (selector[0] === '.') return this.classList.contains(selector.slice(1));
    return selector[0] === '#' ? this.getAttribute('id') === selector.slice(1) : this.tag === selector;
  }
  closest(selector) {
    return this.matches(selector) ? this : (this.parentNode?.closest(selector) ?? null);
  }
  querySelectorAll(selector) {
    return [...this.descendants()].filter(node => node.matches(selector));
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  dispatch(type) {
    this.dispatchEvent(new Event(type));
  }
  click() {
    const event = new Event('click', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'target', { value: this });
    for (let node = this; node && !event.cancelBubble; node = node.parentNode) node.dispatchEvent(event);
  }
  focus() {
    this.ownerDocument.activeElement = this;
    this.focused++;
  }
  showModal() {
    this.open = true;
  }
  close(value) {
    this.open = false;
    this.returnValue = value;
    this.dispatch('close');
  }
}
function createDocument() {
  const document = Object.assign(new EventTarget(), {
    activeElement: null,
    createElement: tag => new Element(tag, document),
    createTextNode: data => Object.assign(new Element('#text', document), { data }),
  });
  document.documentElement = document.createElement('html');
  document.querySelector = selector => document.documentElement.querySelector(selector);
  document.querySelectorAll = selector => document.documentElement.querySelectorAll(selector);
  document.getElementById = id => document.querySelector('#' + id);
  document.head = document.createElement('head');
  document.documentElement.append(document.head);
  return document;
}
function controlsIn(html) {
  // Read labels and limits by ID from the page under test.
  const document = createDocument(),
    controls = new Map();
  document.getElementById = id => controls.get(id) ?? null;
  for (const [tag, name] of html.matchAll(/<([\w-]+)\b[^>]*\bid="[^"]+"[^>]*>/g)) {
    const node = document.createElement(name);
    for (const [, key, value] of tag.matchAll(/([\w-]+)="([^"]*)"/g)) node.setAttribute(key, value);
    node.id = node.getAttribute('id');
    controls.set(node.id, node);
    Object.assign(node, {
      hidden: /\shidden\b/.test(tag),
      disabled: /\sdisabled(?=[\s>])/.test(tag),
      tabIndex: Number(node.getAttribute('tabindex') || 0),
    });
    if (node.hasAttribute('maxlength')) node.maxLength = Number(node.getAttribute('maxlength'));
    node.before = other => {
      other.nextElementSibling = node;
    };
  }
  return document;
}
module.exports = { createDocument, controlsIn, Element };
