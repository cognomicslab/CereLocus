import { readFileSync } from 'node:fs';

export function readAsset(file) {
  return JSON.parse(readFileSync('public/multimodal/' + file + '.json', 'utf8'));
}

export function atlasLabels(atlasId) {
  return JSON.parse(readFileSync('public/atlases/' + atlasId + '/atlas.json', 'utf8')).labels;
}

export const settle = () => new Promise(resolve => setImmediate(resolve));

export function serveProfiles(t, beforeFetch = () => {}) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url);
    await beforeFetch(url);
    return Response.json(readAsset(url.slice('./multimodal/'.length, -'.json'.length)));
  });
  return requests;
}

export function findAll(node, className) {
  const matches = node.className?.split(' ').includes(className) ? [node] : [];
  return matches.concat((node.children || []).flatMap(child => findAll(child, className)));
}

export function find(node, className) {
  return findAll(node, className)[0];
}

// Only implement the DOM used by the profile and its two host controllers.
export function createElementNS(namespaceURI, tagName) {
  const node = createElement(tagName);
  node.namespaceURI = namespaceURI;
  return node;
}

export function createElement(tagName) {
  return {
    tagName,
    dataset: {},
    children: [],
    className: '',
    value: '',
    classList: { add() {}, remove() {}, toggle() {} },
    style: {
      setProperty(name, value) {
        this[name] = value;
      },
    },
    get options() {
      return this.children;
    },
    get textContent() {
      return this.children.map(child => child.textContent ?? child).join(' ');
    },
    set textContent(value) {
      this.children = [String(value)];
    },
    append(...nodes) {
      for (const node of nodes) {
        if (typeof node === 'object') node.parent = this;
        this.children.push(node);
      }
    },
    replaceChildren(...nodes) {
      this.children = [];
      this.append(...nodes);
    },
    replaceWith(node) {
      const siblings = this.parent.children;
      siblings[siblings.indexOf(this)] = node;
      node.parent = this.parent;
    },
    querySelector(selector) {
      if (selector === 'summary > span') return this.children[0]?.children[0];
      return null;
    },
    setAttribute(key, value) {
      if (key === 'class') this.className = value;
      this[key] = value;
    },
    addEventListener(type, handler) {
      this[type] = handler;
    },
  };
}
