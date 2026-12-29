import { describe, expect, it } from 'vitest';
import type { LocalPostScheduleRecord } from './local-post-schedule-store.js';
import { buildDraftBoxEntries } from './draft-box.js';

describe('Draft Box model', () => {
  it('includes saved post drafts, preserves owner copy and links to the selected record', () => {
    const entries = buildDraftBoxEntries({
      personaId: 'persona-1',
      creativeHistory: [],
      localSchedule: null,
      postDrafts: [{
        id: 'draft-1', personaId: 'persona-1', caption: 'draftBox.title', tagsText: '#note',
        visibility: 'private', category: null, attachments: [],
        updatedAt: '2026-09-12T00:00:00.000Z',
        source: 'realm-persona-studio.local-post-draft-editor', candidateOnly: true, publicTruth: false,
      }],
    });
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      kind: 'post-draft', title: 'draftBox.title', detail: 'draftBox.title',
      actionPath: '/portfolio/id/persona-1/posts?draft=draft-1', truthBoundary: 'local-only',
    });
  });

  it('maps local creative history into candidate-only draft entries', () => {
    const entries = buildDraftBoxEntries({
      personaId: 'persona-1',
      postDrafts: [],
      creativeHistory: [{
        id: 'voice-1',
        personaId: 'persona-1',
        sourceContentHash: 'hash-persona-1',
        kind: 'voice-demo-candidate',
        sourceKind: 'generated',
        reviewState: 'candidate-only',
        label: 'Voice demo candidate',
        createdAt: '2026-06-18T01:00:00.000Z',
        source: 'Runtime audio.synthesize',
        publicTruth: false,
        detail: 'artifact-voice-1',
        artifactIds: ['artifact-voice-1'],
      }, {
        id: 'image-1',
        personaId: 'persona-1',
        sourceContentHash: 'hash-persona-1',
        kind: 'runtime-image-candidate',
        sourceKind: 'generated',
        reviewState: 'candidate-only',
        label: 'Runtime image candidate',
        createdAt: '2026-06-18T00:00:00.000Z',
        source: 'Runtime image.generate',
        publicTruth: false,
        detail: 'artifact-image-1',
        artifactIds: ['artifact-image-1'],
      }],
      localSchedule: null,
    });

    expect(entries).toEqual([{
      id: 'creative:voice-1',
      kind: 'voice-demo',
      voice: { url: undefined, script: undefined },
      destination: 'voice',
      status: 'needs-review',
      truthBoundary: 'candidate-only',
      title: 'Voice demo candidate',
      detail: 'artifact-voice-1',
      source: 'Runtime audio.synthesize',
      createdAt: '2026-06-18T01:00:00.000Z',
      actionPath: '/portfolio/id/persona-1/identity',
    }, {
      id: 'creative:image-1',
      kind: 'identity-image',
      destination: 'identity',
      status: 'needs-review',
      truthBoundary: 'candidate-only',
      title: 'Runtime image candidate',
      detail: 'artifact-image-1',
      source: 'Runtime image.generate',
      createdAt: '2026-06-18T00:00:00.000Z',
      actionPath: '/portfolio/id/persona-1/identity',
    }]);
  });

  it('maps the single local schedule as local-only and due-aware', () => {
    const schedule: LocalPostScheduleRecord = {
      localKey: 'persona-1:2026-06-18T00:00:00.000Z',
      personaId: 'persona-1',
      savedAt: '2026-06-18T00:00:00.000Z',
      localRunAt: '2026-06-18T00:00:00.000Z',
      source: 'realm-persona-studio.local-single-post-schedule-store',
      appLocalOnly: true,
      execution: {
        mode: 'foreground-when-due',
        realmPublish: 'pending-owner-app-open',
      },
      candidate: {
        candidate: true,
        localRunAt: '2026-06-18T00:00:00.000Z',
        source: 'realm-persona-studio.local-single-post-schedule',
        appLocalOnly: true,
        boundary: {
          scope: 'app-local-only',
          realmPublish: 'not-created',
          realmScheduling: 'not-created',
          moderation: 'not-claimed',
        },
        postCandidate: {
          candidate: true,
          source: 'realm-persona-studio.local-post-draft',
          personaRef: {
            source: 'Nimi App Access realm.personaCharacter.getOwned',
            sourceKind: 'personaCharacter',
            sourceRef: {
              kind: 'personaCharacter',
              worldId: 'world-oasis',
              id: 'persona-1',
              sourceHash: 'source-hash-persona-1',
            },
            sourceRefKey: 'personaCharacter:world-oasis:persona-1:source-hash-persona-1',
            handle: 'persona_1',
            displayName: 'Persona One',
          },
          realmCreatePost: {
            caption: 'Reviewed launch note',
            tags: ['launch'],
            attachments: [],
          },
          review: {
            humanReviewed: true,
          },
        },
      },
    };

    expect(buildDraftBoxEntries({
      personaId: 'persona-1',
      postDrafts: [],
      creativeHistory: [],
      localSchedule: schedule,
      now: new Date('2026-06-18T00:01:00.000Z'),
    })[0]).toMatchObject({
      id: 'schedule:persona-1:2026-06-18T00:00:00.000Z',
      kind: 'scheduled-post',
      destination: 'schedule',
      status: 'ready-when-due',
      truthBoundary: 'local-only',
      title: 'draftBox.scheduledPostTitle',
      detail: 'Reviewed launch note',
      actionPath: '/portfolio/id/persona-1/posts',
    });
  });
});

it('exposes a replay for the requested persona only, never using an artifact identifier as the script', () => {
  const record = {
    id: 'one', personaId: 'xu', sourceContentHash: 'hash', kind: 'voice-demo-candidate',
    sourceKind: 'generated', reviewState: 'candidate-only', label: 'Sample',
    createdAt: '2026-12-26T12:30:00Z', source: 'Runtime', publicTruth: false,
    detail: 'A new line.', artifactIds: ['via-local-id'], previewUrl: 'blob:local',
  } as const;
  const samples = buildDraftBoxEntries({
    personaId: 'xu', localSchedule: null, postDrafts: [],
    creativeHistory: [
      { ...record, artifactIds: [...record.artifactIds] },
      { ...record, artifactIds: ['via-local-id'], detail: 'via-local-id', id: 'two' },
      { ...record, artifactIds: ['other'], personaId: 'other' },
    ],
  });
  expect(samples.map(item => item.voice)).toEqual([
    { url: 'blob:local', script: 'A new line.' },
    { url: 'blob:local', script: undefined },
  ]);
});
