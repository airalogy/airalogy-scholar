// @vitest-environment jsdom
import { createApp } from 'vue'
import { expect, it } from 'vitest'
import Panel from '@/components/ConnectorImportProgress.vue'
import i18n from '@/i18n'
import type { Connector } from '@/api/connectors'
const now = Date.parse('2026-12-09T10:00:00Z')
const base: Connector = {id:'x',name:'Adapter',credentialStatus:'active',checkedAt:new Date(now).toISOString(),staleAt:new Date(now+3600000).toISOString(),expectedHours:1,adapterVersion:'1',items:[{key:'a',kind:'theses',name:'Archive',result:'readable',sourceTotal:99}],directory:null,theses:{lastDraftAt:new Date(now).toISOString(),draftsCreated:99}}
function render(card: Connector, canManage=false): {host:HTMLElement; stop:()=>void} {
  const host=document.createElement('div')
  const app=createApp(Panel,{card,slug:'example',now,canManage}).use(i18n);app.mount(host)
  return {host, stop:()=>app.unmount()}
}
it('does not mistake matching source and historical counts for snapshot coverage', () => {
  const {host,stop}=render(base)
  try {
    expect(host.querySelector('.ws-badge')?.textContent).toMatch(/未知|unknown/i)
    expect(host.querySelector('dd')).toBeNull()
    expect(host.querySelector('a')).toBeNull()
  } finally {stop()}
})
it('shows disjoint totals, counts held separately from outstanding and marks an old observation as historical', () => {
  const {host,stop}=render({...base,coverage:[{kind:'theses',batchKey:'a'.repeat(64),observedAt:'2026-12-01T00:00:00Z',total:10,verified:4,pending:1,held:2,omitted:1,state:'partial',runId:null}]},true)
  try {
    expect(Array.from(host.querySelectorAll('dd'),el=>el.textContent)).toEqual(['4','3','1','2'])
    expect(host.querySelector('.caveat')?.textContent).toMatch(/历史|historical/i)
    expect(host.querySelector('a')?.getAttribute('href')).toContain('#system-credentials')
  } finally {stop()}
})
it('distinguishes same revision, changed revision and absent revision even when all counts match', () => {
  for (const [revision, expected] of [['a',/最近核实|most recently verified/i],['b',/来源已有新版|newer source/i]] as const) {
    const {host,stop}=render({...base,sourceRevisions:[{kind:'theses',revision:revision.repeat(64),observedAt:base.checkedAt!}],coverage:[{kind:'theses',batchKey:'f'.repeat(64),sourceRevision:'a'.repeat(64),observedAt:base.checkedAt!,total:2,verified:2,held:0,pending:0,omitted:0,state:'complete',runId:null}]})
    try { expect(host.querySelector('.caveat')?.textContent).toMatch(expected) } finally {stop()}
  }
})
it('names a failed preparation without inventing missing or imported counts', () => {
  const {host,stop}=render({...base,preparationIssue:{at:base.checkedAt!,reason:'identity'}})
  try {
    expect(host.querySelector('.blocked')?.textContent).toMatch(/身份|identity/i)
    expect(host.querySelector('dd')).toBeNull()
  } finally {stop()}
})
