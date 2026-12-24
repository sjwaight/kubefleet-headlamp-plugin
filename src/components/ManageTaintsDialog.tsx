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
import Alert from '@mui/material/Alert';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import { useState } from 'react';

export type MemberClusterTaint = {
  key: string;
  value?: string;
  effect: string;
};

export type TaintMemberCluster = {
  cluster?: string;
  getName: () => string;
  jsonData: {
    apiVersion?: string;
    spec?: { taints?: MemberClusterTaint[] | null };
  };
};

function formatTaint(taint: MemberClusterTaint) {
  return `${taint.key} = ${taint.value ?? ''}`;
}

function parseTaint(input: string) {
  const match = input.trim().match(/^([^=\s]+)\s*=\s*([^=\s]*)$/);
  if (!match) {
    throw new Error(
      'Enter each taint as key = value. The key is required; the value may be empty.'
    );
  }
  return { key: match[1], value: match[2] };
}

export function ManageTaintsDialog({
  memberCluster,
  onClose,
}: {
  memberCluster: TaintMemberCluster;
  onClose: () => void;
}) {
  const [originalTaints] = useState(() => memberCluster.jsonData.spec?.taints ?? []);
  const [entries, setEntries] = useState(() => originalTaints.map(formatTaint));
  const [removedTaints, setRemovedTaints] = useState<number[]>([]);
  const [newTaint, setNewTaint] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState('');
  const hasChanges =
    Boolean(newTaint.trim()) ||
    removedTaints.length > 0 ||
    entries.some((entry, index) => entry !== formatTaint(originalTaints[index]));

  const handleSubmit = async () => {
    setError('');
    setIsSubmitting(true);
    try {
      const taints = originalTaints.flatMap((taint, index) =>
        removedTaints.includes(index)
          ? []
          : [
              entries[index] === formatTaint(taint)
                ? taint
                : { ...taint, ...parseTaint(entries[index]) },
            ]
      );
      const additions = newTaint.trim() ? [{ ...parseTaint(newTaint), effect: 'NoSchedule' }] : [];
      const finalTaints = [...taints, ...additions];
      const identities = finalTaints.map(taint => JSON.stringify([taint.key, taint.effect]));
      if (new Set(identities).size !== identities.length) {
        throw new Error('Taints must have unique key and effect combinations.');
      }

      const apiVersion = memberCluster.jsonData.apiVersion;
      if (!apiVersion || !/^cluster\.kubernetes-fleet\.io\/v1(?:beta1)?$/.test(apiVersion)) {
        throw new Error('Member cluster is missing a valid API version.');
      }
      const changes = originalTaints
        .map((taint, index) => ({ taint, index }))
        .reverse()
        .flatMap(({ taint, index }) => {
          if (removedTaints.includes(index)) {
            return [{ op: 'remove', path: `/spec/taints/${index}` }];
          }
          return entries[index] === formatTaint(taint)
            ? []
            : [
                {
                  op: 'replace',
                  path: `/spec/taints/${index}`,
                  value: { ...taint, ...parseTaint(entries[index]) },
                },
              ];
        });
      // Guard indexed changes against concurrent changes to the taint list.
      const operations = [
        ...(changes.length
          ? [{ op: 'test', path: '/spec/taints', value: originalTaints }, ...changes]
          : []),
        ...additions.map(taint => ({
          op: 'add',
          path: '/spec/taints/-',
          value: taint,
        })),
      ];
      const isFirstTaint = originalTaints.length === 0;
      await ApiProxy.request(
        `/apis/${apiVersion}/memberclusters/${encodeURIComponent(memberCluster.getName())}`,
        {
          method: 'PATCH',
          cluster: memberCluster.cluster ?? null,
          headers: {
            'Content-Type': isFirstTaint
              ? 'application/merge-patch+json'
              : 'application/json-patch+json',
          },
          body: JSON.stringify(isFirstTaint ? { spec: { taints: finalTaints } } : operations),
        }
      );
      onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onClose={() => !isSubmitting && onClose()}
      fullWidth
      maxWidth="sm"
      aria-labelledby="manage-taints-title"
    >
      <Box
        component="form"
        onSubmit={event => {
          event.preventDefault();
          if (!isSubmitting && hasChanges) {
            void handleSubmit();
          }
        }}
      >
        <DialogTitle id="manage-taints-title">Manage taints</DialogTitle>
        <DialogContent>
          <Box display="flex" flexDirection="column" gap={2} mt={1}>
            <Typography>Member cluster: {memberCluster.getName()}</Typography>
            {originalTaints.length === 0 && <Typography>No taints applied.</Typography>}
            {entries.map((entry, index) =>
              removedTaints.includes(index) ? null : (
                <Box key={index} display="flex" alignItems="center" gap={1}>
                  <TextField
                    label={`Taint ${index + 1}`}
                    value={entry}
                    onChange={event =>
                      setEntries(
                        entries.map((value, i) => (i === index ? event.target.value : value))
                      )
                    }
                    helperText={`Effect: ${originalTaints[index].effect}`}
                    disabled={isSubmitting}
                    fullWidth
                  />
                  <Button
                    color="error"
                    onClick={() => setRemovedTaints([...removedTaints, index])}
                    disabled={isSubmitting}
                    aria-label={`Delete taint ${index + 1}`}
                  >
                    Delete
                  </Button>
                </Box>
              )
            )}
            <TextField
              label="New taint"
              placeholder="key = value"
              value={newTaint}
              onChange={event => setNewTaint(event.target.value)}
              helperText="Format: key = value. Effect: NoSchedule."
              disabled={isSubmitting}
              fullWidth
            />
            {error && <Alert severity="error">{error}</Alert>}
          </Box>
        </DialogContent>
        <DialogActions>
          <Button onClick={onClose} disabled={isSubmitting}>
            Cancel
          </Button>
          <Button type="submit" variant="contained" disabled={isSubmitting || !hasChanges}>
            {isSubmitting ? 'Saving...' : 'Save'}
          </Button>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
