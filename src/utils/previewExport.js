import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { compressBase64Img } from './htmlCopy'

/**
 * Roll20/코코포리아 스타일 행 → 내보내기용 HTML.
 *
 * 원본 base64 이미지를 넣은 채로 전체를 렌더링하면, 같은 인장이 발언 묶음마다 반복되면서
 * 브라우저의 문자열 최대 길이(Chrome 약 5.4억 자)를 넘고 뒷부분이 에러 없이 잘려나감.
 * 그래서 이미지·본문을 짧은 표식으로 바꿔 뼈대만 렌더링하고, 압축한 이미지를 나중에 끼워 넣음.
 */

// 아바타는 화면에 36~44px로만 보이므로 첨부 이미지보다 훨씬 작게 압축
const AVATAR_MAX = 96
const CONTENT_MAX = 400
const QUALITY = 0.72

// 본문에 나올 일이 없는 사용자 영역 문자(PUA)를 표식으로 사용
const HTML_FIELDS = ['content', 'templateHtml', 'formattedHtml']
const slotOf = (field) => `\uE000${field}\uE001`
const SLOT_RE = /\uE000(\w+)\uE001/g
const AVATAR_SLOT = 'data:,avatar' // 행 컴포넌트가 data: 로 시작하는 iconUrl 만 그리므로 형식을 맞춤
const AVATAR_IMG_RE = /<img src="data:,avatar"[^>]*>/
const DATA_SRC_RE = /src="(data:[^"]+)"/g

function renderSkeleton({ msg, isContinuation, isLastInGroup }, Row, hideAvatar) {
  const light = { ...msg }
  for (const f of HTML_FIELDS) if (msg[f]) light[f] = slotOf(f)
  if (msg.iconUrl?.startsWith('data:')) light.iconUrl = AVATAR_SLOT
  return renderToStaticMarkup(createElement(Row, { msg: light, isContinuation, isLastInGroup, hideAvatar }))
}

// 같은 이미지·배경색·크기 조합은 한 번만 압축
function createImagePool() {
  const pool = new Map()
  return {
    add(src, bg, max) {
      const bySrc = pool.get(src) || pool.set(src, new Map()).get(src)
      const key = `${bg}|${max}`
      if (!bySrc.has(key)) bySrc.set(key, { src, bg, max, out: src })
      return bySrc.get(key)
    },
    compressAll() {
      const all = [...pool.values()].flatMap(m => [...m.values()])
      return Promise.all(all.map(async (e) => {
        e.out = await compressBase64Img(e.src, QUALITY, e.bg, e.max, e.max)
      }))
    },
  }
}

/**
 * @param {boolean} dedupe  true = 반복되는 인장·스타일을 CSS 클래스로 한 번만 정의 (파일 다운로드용)
 *                          false = 전부 인라인 (블로그 붙여넣기용. 에디터가 class/style 태그를 지울 수 있음)
 * @returns {Promise<{ css: string, rows: string[] }>}
 */
export async function buildPreviewHtml({ rows, Row, hideAvatar, resolveImgBg, dedupe }) {
  const pool = createImagePool()

  const prepared = rows.map((row) => {
    const skeleton = renderSkeleton(row, Row, hideAvatar)
    const bg = resolveImgBg(skeleton.startsWith('<div data-dialogue="true"'))
    const avatar = skeleton.includes(AVATAR_SLOT) ? pool.add(row.msg.iconUrl, bg, AVATAR_MAX) : null
    const images = new Map()
    for (const f of HTML_FIELDS) {
      for (const [, src] of (row.msg[f] || '').matchAll(DATA_SRC_RE)) {
        images.set(src, pool.add(src, bg, CONTENT_MAX))
      }
    }
    return { msg: row.msg, skeleton, avatar, images }
  })

  await pool.compressAll()

  const styleClass = new Map()  // 인라인 스타일 → 클래스명
  const avatarClass = new Map() // 이미지 항목 → 클래스명
  const classFor = (map, key, prefix) => {
    if (!map.has(key)) map.set(key, `${prefix}${map.size}`)
    return map.get(key)
  }

  const htmlRows = prepared.map(({ msg, skeleton, avatar, images }) => {
    let html = skeleton
    if (dedupe) {
      if (avatar) html = html.replace(AVATAR_IMG_RE, () => `<div class="${classFor(avatarClass, avatar, 'tx-a')}"></div>`)
      // 본문을 끼우기 전이라 행 컴포넌트의 스타일만 바뀜 (롤 템플릿 등 본문 인라인 스타일은 그대로)
      html = html
        .replace(/ data-dialogue="true"/g, '')
        .replace(/ style="([^"]*)"/g, (_, style) => ` class="${classFor(styleClass, style, 'tx-s')}"`)
    } else if (avatar) {
      html = html.replace(AVATAR_SLOT, () => avatar.out)
    }
    return html.replace(SLOT_RE, (_, f) => (
      images.size ? msg[f].replace(DATA_SRC_RE, (m, src) => `src="${images.get(src).out}"`) : msg[f]
    ))
  })

  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&')
  const css = [
    ...[...styleClass].map(([style, name]) => `.${name}{${unescape(style)}}`),
    ...[...avatarClass].map(([img, name]) => (
      `.${name}{width:100%;height:100%;background:url("${img.out}") center/cover;-webkit-print-color-adjust:exact;print-color-adjust:exact}`
    )),
  ].join('\n')

  return { css, rows: htmlRows }
}
