/*
 * Copyright 2026 The KubeFleet Authors.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 * http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import { ApiProxy } from '@kinvolk/headlamp-plugin/lib';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ReactNode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlacementPoliciesCapability } from './PlacementPoliciesCapability';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
}));
vi.mock('react-router-dom', () => ({ useLocation: () => ({ search: '' }) }));
vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  DateLabel: () => null,
  Link: ({ children }: { children: ReactNode }) => <span>{children}</span>,
  SectionBox: ({ children }: { children: ReactNode }) => <>{children}</>,
  StatusLabel: ({ children }: { children: ReactNode }) => <>{children}</>,
  ResourceListView: ({
    data,
    actions,
  }: {
    data: object[];
    actions: { id: string; action: (props: object) => ReactNode }[];
  }) => (
    <>
      {data.map((item, index) => (
        <MockPlacementActions key={index} item={item} actions={actions} />
      ))}
    </>
  ),
}));

function MockPlacementActions({
  item,
  actions,
}: {
  item: object;
  actions: { id: string; action: (props: object) => ReactNode }[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button onClick={() => setOpen(true)}>Placement actions</button>
      {open && (
        <ul role="menu">
          {actions
            .find(action => action.id === 'detect-drifted-placements')
            ?.action({ item, closeMenu: () => setOpen(false) })}
        </ul>
      )}
    </>
  );
}

const request = vi.mocked(ApiProxy.request);

afterEach(() => {
  cleanup();
  request.mockReset();
});

function renderPlacement(source: object, namespace?: string) {
  const item = { jsonData: source, cluster: 'hub', getNamespace: () => namespace };
  render(
    <PlacementPoliciesCapability
      clusterPlacements={namespace ? [] : [item]}
      resourcePlacements={namespace ? [item] : []}
      getPlacementScope={() => (namespace ? 'Namespace' : 'Cluster')}
      getPlacementPolicyType={() => 'PickAll'}
      getPlacementStrategyType={() => 'External'}
    />
  );
}

function openPlacementActions() {
  fireEvent.click(screen.getByRole('button', { name: 'Placement actions' }));
}

describe('drift detection placement', () => {
  it('creates a uniquely named cluster placement from the preferred API version', async () => {
    const source = {
      apiVersion: 'placement.kubernetes-fleet.io/v1beta1',
      kind: 'ClusterResourcePlacement',
      metadata: { name: 'primary', uid: 'original-uid', labels: { source: 'original' } },
      spec: {
        resourceSelectors: [{ group: '', version: 'v1', kind: 'Namespace', name: 'team' }],
        policy: { placementType: 'PickAll' },
        strategy: { type: 'External' },
      },
      status: { observedResourceIndex: '1' },
    };
    const converted = {
      ...source,
      apiVersion: 'placement.kubernetes-fleet.io/v1',
      spec: {
        ...source.spec,
        strategy: {
          type: 'External',
          applyStrategy: {
            type: 'ServerSideApply',
            comparisonOption: 'FullComparison',
            serverSideApplyConfig: { forceConflicts: true },
          },
        },
      },
    };
    request.mockImplementation(async (path, params) => {
      if (params?.method === 'POST') {
        return { metadata: { name: 'primary-drift-abcde' } };
      }
      if (path === '/apis/placement.kubernetes-fleet.io/v1') {
        return { resources: [{ name: 'clusterresourceplacements' }] };
      }
      if (path === '/apis/placement.kubernetes-fleet.io/v1/clusterresourceplacements/primary') {
        return converted;
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    renderPlacement(source);
    openPlacementActions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Detect placement drift' }));

    await screen.findByText('primary-drift-abcde');
    expect(request).toHaveBeenCalledWith(
      '/apis/placement.kubernetes-fleet.io/v1/clusterresourceplacements/primary',
      { cluster: 'hub' },
      false
    );
    const createCall = request.mock.calls.find(([, params]) => params?.method === 'POST');
    expect(createCall?.[0]).toBe(
      '/apis/placement.kubernetes-fleet.io/v1/clusterresourceplacements'
    );
    expect(createCall?.[1]).toMatchObject({ method: 'POST', cluster: 'hub' });
    const body = JSON.parse(String(createCall?.[1]?.body));
    expect(body).toEqual({
      apiVersion: 'placement.kubernetes-fleet.io/v1',
      kind: 'ClusterResourcePlacement',
      metadata: { generateName: 'primary-drift-' },
      spec: {
        resourceSelectors: converted.spec.resourceSelectors,
        policy: converted.spec.policy,
        strategy: {
          applyStrategy: {
            type: 'ReportDiff',
            comparisonOption: 'FullComparison',
            whenToApply: 'Always',
            whenToTakeOver: 'Never',
          },
        },
      },
    });
    expect(source.spec.strategy).toEqual({ type: 'External' });
  });

  it('falls back to v1beta1 and creates in the source namespace on every action', async () => {
    const source = {
      apiVersion: 'placement.kubernetes-fleet.io/v1beta1',
      kind: 'ResourcePlacement',
      metadata: { name: 'a'.repeat(63), namespace: 'team' },
      spec: {
        resourceSelectors: [{ group: 'apps', version: 'v1', kind: 'Deployment', name: 'web' }],
        policy: { placementType: 'PickN', numberOfClusters: 2 },
        strategy: { type: 'RollingUpdate', rollingUpdate: { maxUnavailable: '25%' } },
      },
    };
    let created = 0;
    request.mockImplementation(async (path, params) => {
      if (params?.method === 'POST') {
        created += 1;
        return { metadata: { name: `drift-${created}` } };
      }
      if (path.endsWith('/v1')) {
        throw Object.assign(new Error('Not found'), { status: 404 });
      }
      if (path.endsWith('/v1beta1')) {
        return { resources: [{ name: 'resourceplacements' }] };
      }
      throw new Error(`Unexpected request: ${path}`);
    });

    renderPlacement(source, 'team');
    openPlacementActions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Detect placement drift' }));
    await screen.findByText('drift-1');
    openPlacementActions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Detect placement drift' }));
    await screen.findByText('drift-2');

    const posts = request.mock.calls.filter(([, params]) => params?.method === 'POST');
    expect(posts).toHaveLength(2);
    expect(posts[0][0]).toBe(
      '/apis/placement.kubernetes-fleet.io/v1beta1/namespaces/team/resourceplacements'
    );
    const body = JSON.parse(String(posts[0][1]?.body));
    expect(body).toMatchObject({
      kind: 'ResourcePlacement',
      metadata: { namespace: 'team' },
      spec: {
        policy: source.spec.policy,
        resourceSelectors: source.spec.resourceSelectors,
        strategy: {
          applyStrategy: {
            type: 'ReportDiff',
            comparisonOption: 'FullComparison',
            whenToApply: 'Always',
            whenToTakeOver: 'Never',
          },
        },
      },
    });
    expect(body.metadata.generateName).toBe(`${'a'.repeat(51)}-drift-`);
  });

  it('surfaces discovery failures without creating a placement', async () => {
    request.mockRejectedValue(Object.assign(new Error('Discovery forbidden'), { status: 403 }));
    renderPlacement({
      apiVersion: 'placement.kubernetes-fleet.io/v1',
      kind: 'ClusterResourcePlacement',
      metadata: { name: 'primary' },
      spec: {},
    });

    openPlacementActions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Detect placement drift' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Discovery forbidden');
    openPlacementActions();
    await waitFor(() =>
      expect(
        screen
          .getByRole('menuitem', { name: 'Detect placement drift' })
          .getAttribute('aria-disabled')
      ).not.toBe('true')
    );
    expect(request).toHaveBeenCalledOnce();
  });

  it('surfaces creation failures', async () => {
    request.mockImplementation(async (_path, params) => {
      if (params?.method === 'POST') {
        throw new Error('Creation forbidden');
      }
      return { resources: [{ name: 'clusterresourceplacements' }] };
    });
    renderPlacement({
      apiVersion: 'placement.kubernetes-fleet.io/v1',
      kind: 'ClusterResourcePlacement',
      metadata: { name: 'primary' },
      spec: {},
    });

    openPlacementActions();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Detect placement drift' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Creation forbidden');
    expect(request.mock.calls.filter(([, params]) => params?.method === 'POST')).toHaveLength(1);
  });
});
