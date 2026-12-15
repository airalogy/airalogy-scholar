// @vitest-environment jsdom

import { describe, expect, it } from 'vitest'
import type { RouteRecordRaw } from 'vue-router'
import { appRoutes } from '@/router'

const routeByName = (name: string): RouteRecordRaw => {
  const route = appRoutes.find((item) => item.name === name)
  if (!route) {
    throw new Error(`Missing route: ${name}`)
  }
  return route
}

describe('public route policies', () => {
  it.each([
    ['Theses', '/theses'], ['ThesisSubmit', '/theses/submit'], ['MyTheses', '/theses/mine'],
    ['ThesisEdit', '/theses/:id/edit'], ['ThesisDetail', '/theses/:id'],
  ])('retains the existing %s route and thesis feature gate after navigation consolidation', (name, path) => {
    expect(routeByName(name!).path).toBe(path)
    expect(routeByName(name!).meta?.featureKey).toBe('degreeTheses')
  })

  it.each([
    'Papers',
    'OutputCatalogue',
    'InstitutionCollegePapers',
    'LabPapers',
    'ScholarPapers',
    'PaperDetail',
    'Scholars',
    'ScholarDetail',
    'LabDetail',
    'Theses',
    'ThesisDetail',
    'About',
  ])('allows anonymous browsing on %s', (name) => {
    expect(routeByName(name).meta?.allowAnonymous).toBe(true)
  })

  it('keeps version information available even when institution content requires sign-in', () => {
    expect(routeByName('About').meta?.publicContent).not.toBe(true)
  })

  it.each([
    'Upload',
    'ThesisSubmit',
    'MyTheses',
    'ThesisEdit',
    'Favorites',
    'MyUploads',
    'Settings',
    'MyReviewTasks',
    'ReviewTaskDetail',
    'ReviewProgress',
  ])('keeps %s behind sign-in', (name) => {
    expect(routeByName(name).meta?.allowAnonymous).not.toBe(true)
  })
})
