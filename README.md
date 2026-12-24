# KubeFleet Manager Headlamp Plugin

[![Artifact Hub](https://img.shields.io/endpoint?url=https://artifacthub.io/badge/repository/kubefleet-manager)](https://artifacthub.io/packages/search?repo=kubefleet-manager)

A Headlamp plugin for managing KubeFleet resources via a hub cluster, providing visibility into multi-cluster fleet operations.

![KubeFleet Manager in Headlamp](https://raw.githubusercontent.com/kubefleet-dev/kubefleet-headlamp-plugin/refs/heads/main/kubfleet-manager-01.png)

## Prerequisites

The target cluster must have the [KubeFleet](https://kubefleet.dev/) CRDs and hub-agent installed. You can access the cluster using its `kubeconfig`.

The easiest way to get going is to try the [KubeFleet quickstart using kind clusters](https://kubefleet.dev/docs/getting-started/kind/) on your local computer.

The plugin supports Fleet `v1` and `v1beta1` APIs. New Fleet resource templates use `v1` when the resource is served in that version and fall back to `v1beta1` otherwise. API discovery must be accessible on the target cluster.

## Member cluster taints

The Member Clusters list shows each cluster's taints, or **None** when no taints are applied. Select **Manage taints** from a cluster's actions menu to edit existing taints or add a new taint in `key = value` format. New taints use the `NoSchedule` effect; existing effects are preserved.

Saving the first taint uses a merge patch to initialize `spec.taints`. Adding a taint to an existing list uses a JSON patch append, preserving existing entries. Indexed edits are guarded against concurrent taint changes; if a save fails, the form displays the error and keeps your input.

## Drift detection

In Resource Placements, select **Detect placement drift** from a placement's actions to create a separate, uniquely named placement with the same resource selectors and scheduling policy. Its `ReportDiff` apply strategy reports differences without applying changes to member resources. Each action creates another placement; the original is unchanged.

The new placement schedules independently, so dynamic policies such as `PickN` may select different member clusters from the original placement. Differences appear in the new placement's `status.placementStatuses[].diffedPlacements`.

## Development

The plugin requires you have Headlamp (https://headlamp.dev/) available on your machine if you want an end-to-end debugging experience.

```bash
npm install
npm start   # watch mode
npm run build
npm run tsc
npm run lint
```
