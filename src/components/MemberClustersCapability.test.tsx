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
import { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemberClusterTaint, TaintMemberCluster } from './ManageTaintsDialog';
import { MemberClustersCapability } from './MemberClustersCapability';

vi.mock('@kinvolk/headlamp-plugin/lib', () => ({
  ApiProxy: { request: vi.fn() },
}));

vi.mock('@kinvolk/headlamp-plugin/lib/CommonComponents', () => ({
  Link: ({ children }: { children: ReactNode }) => <>{children}</>,
  StatusLabel: ({ children }: { children: ReactNode }) => <>{children}</>,
  ResourceListView: ({
    resourceClass,
    columns,
    actions,
  }: {
    resourceClass: { item: TaintMemberCluster };
    columns: {
      label: string;
      getValue: (item: TaintMemberCluster) => ReactNode;
      render?: (item: TaintMemberCluster) => ReactNode;
    }[];
    actions: { action: (props: object) => ReactNode }[];
  }) => (
    <>
      {columns.map(column => (
        <div key={column.label}>
          <span>{column.label}</span>
          <span>
            {column.render
              ? column.render(resourceClass.item)
              : column.getValue(resourceClass.item)}
          </span>
        </div>
      ))}
      {actions[0].action({ item: resourceClass.item, closeMenu: () => {} })}
    </>
  ),
}));

const request = vi.mocked(ApiProxy.request);
const existingTaint = { key: 'existing', value: 'old', effect: 'NoSchedule' };
const addedTaint = { key: 'test-key1', value: 'test-value1', effect: 'NoSchedule' };

function openForm(taints?: MemberClusterTaint[] | null, version = 'v1') {
  const item = {
    cluster: 'hub',
    getName: () => 'kind-cluster-1',
    jsonData: { apiVersion: `cluster.kubernetes-fleet.io/${version}`, spec: { taints } },
  };
  render(<MemberClustersCapability memberClusterResourceClass={{ item }} />);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Manage taints' }));
}

function addTaint() {
  fireEvent.change(screen.getByRole('textbox', { name: 'New taint' }), {
    target: { value: 'test-key1 = test-value1' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
}

afterEach(() => {
  cleanup();
  request.mockReset();
});

describe('member cluster taints', () => {
  it.each([{ taints: undefined }, { taints: null }, { taints: [] }])(
    'initializes an absent or empty taint list ($taints)',
    async ({ taints }) => {
      openForm(taints);
      expect(screen.getByText('None')).toBeTruthy();
      expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', true);
      addTaint();

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          '/apis/cluster.kubernetes-fleet.io/v1/memberclusters/kind-cluster-1',
          {
            method: 'PATCH',
            cluster: 'hub',
            headers: { 'Content-Type': 'application/merge-patch+json' },
            body: JSON.stringify({ spec: { taints: [addedTaint] } }),
          }
        )
      );
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    }
  );

  it.each(['v1', 'v1beta1'])(
    'appends without replacing existing taints using %s',
    async version => {
      openForm([existingTaint], version);
      expect(screen.getByText('existing=old:NoSchedule')).toBeTruthy();
      expect(screen.getByRole('textbox', { name: 'Taint 1' })).toHaveProperty(
        'value',
        'existing = old'
      );
      addTaint();

      await waitFor(() =>
        expect(request).toHaveBeenCalledWith(
          `/apis/cluster.kubernetes-fleet.io/${version}/memberclusters/kind-cluster-1`,
          {
            method: 'PATCH',
            cluster: 'hub',
            headers: { 'Content-Type': 'application/json-patch+json' },
            body: JSON.stringify([{ op: 'add', path: '/spec/taints/-', value: addedTaint }]),
          }
        )
      );
    }
  );

  it('edits existing taints with a concurrency guard and appends a new taint in one patch', async () => {
    openForm([existingTaint, { key: 'unchanged', effect: 'NoSchedule' }]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Taint 1' }), {
      target: { value: 'edited = updated' },
    });
    addTaint();

    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(JSON.parse(request.mock.calls[0][1]?.body as string)).toEqual([
      {
        op: 'test',
        path: '/spec/taints',
        value: [existingTaint, { key: 'unchanged', effect: 'NoSchedule' }],
      },
      {
        op: 'replace',
        path: '/spec/taints/0',
        value: { key: 'edited', value: 'updated', effect: 'NoSchedule' },
      },
      { op: 'add', path: '/spec/taints/-', value: addedTaint },
    ]);
  });

  it('deletes and edits existing taints before appending a new taint', async () => {
    const secondTaint = { key: 'second', value: 'value', effect: 'NoSchedule' };
    openForm([existingTaint, secondTaint]);
    fireEvent.click(screen.getByRole('button', { name: 'Delete taint 1' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Taint 2' }), {
      target: { value: 'edited = updated' },
    });
    addTaint();

    await waitFor(() => expect(request).toHaveBeenCalledOnce());
    expect(JSON.parse(request.mock.calls[0][1]?.body as string)).toEqual([
      { op: 'test', path: '/spec/taints', value: [existingTaint, secondTaint] },
      {
        op: 'replace',
        path: '/spec/taints/1',
        value: { ...secondTaint, key: 'edited', value: 'updated' },
      },
      { op: 'remove', path: '/spec/taints/0' },
      { op: 'add', path: '/spec/taints/-', value: addedTaint },
    ]);
  });

  it.each([
    ['missing-separator', 'Enter each taint as key = value.'],
    [' = value', 'Enter each taint as key = value.'],
    ['key = bad=value', 'Enter each taint as key = value.'],
    ['existing = duplicate', 'Taints must have unique key and effect combinations.'],
  ])('rejects invalid input: %s', async (input, message) => {
    openForm([existingTaint]);
    fireEvent.change(screen.getByRole('textbox', { name: 'New taint' }), {
      target: { value: input },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect((await screen.findByRole('alert')).textContent).toContain(message);
    expect(request).not.toHaveBeenCalled();
  });

  it('allows an empty taint value and reports API failures without discarding input', async () => {
    request.mockRejectedValue(new Error('Forbidden: cannot patch memberclusters'));
    openForm([existingTaint]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Taint 1' }), {
      target: { value: 'existing = ' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    expect((await screen.findByRole('alert')).textContent).toContain(
      'Forbidden: cannot patch memberclusters'
    );
    expect(screen.getByRole('textbox', { name: 'Taint 1' })).toHaveProperty('value', 'existing = ');
    expect(JSON.parse(request.mock.calls[0][1]?.body as string)[1]).toEqual({
      op: 'replace',
      path: '/spec/taints/0',
      value: { ...existingTaint, value: '' },
    });
    expect(screen.getByRole('button', { name: 'Save' })).toHaveProperty('disabled', false);
  });

  it('discards unsaved edits when cancelled', () => {
    openForm([existingTaint]);
    fireEvent.change(screen.getByRole('textbox', { name: 'Taint 1' }), {
      target: { value: 'changed = value' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Manage taints' }));
    expect(screen.getByRole('textbox', { name: 'Taint 1' })).toHaveProperty(
      'value',
      'existing = old'
    );
    expect(request).not.toHaveBeenCalled();
  });
});
