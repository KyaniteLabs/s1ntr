# Synthetic preference experiments

These offline diagnostics use generated numbers only. They do not load user data or write models. Run from the repository root with dependencies installed.

## Midpoint preference (#19)

`pnpm exec tsx scripts/quality/taste-experiments.ts --midpoint` runs an opt-in shadow comparison. Omit the flag to disable it. A, B and C have axis values 0, 0.5 and 1 at equal quality 0.5. Train on B over A and B over C. Require both margins to be strictly positive. Compare the standard linear fit against a second fit with a squared, centered coordinate. This is a representation check on the training example, with no estimate of generalization.

## Comparison selection (#20)

`pnpm exec tsx scripts/quality/taste-experiments.ts --benchmark` runs a fixed protocol. Use seeds 1–20. Per seed, draw 24 training candidates and 32 independent evaluation candidates with three uniform coordinates and equal technical quality. The synthetic judge ranks by 0.6x − 0.3y + 0.1z. Each strategy queries unique unordered training pairs without replacement.

- **Informative** starts with the farthest pair, then minimizes the absolute prediction gap divided by Euclidean distance. This favors differences nearly perpendicular to the current estimated preference direction.
- **Random** samples uniformly from remaining pairs.
- **Distant** maximizes Euclidean distance.

Refit the same seeded trainer from scratch after each query. At 4, 8, 16 and 32 votes, measure strict agreement on all 496 unseen pairs. A tied prediction earns no credit. Report mean agreement across the same seeds, plus the paired difference from each control at 16 votes as the primary comparison. Evaluation examples never enter selection or training. No parameter tuning on held-out outcomes. The synthetic judge is linear and noiseless. The results cannot establish improvements for people.

## Results

With Node 22.24.0 and the trainer in this change, the linear model ranked B above one endpoint. The quadratic model ranked B above both. This check uses separate in-memory models. Neither the deployed weights nor the scoring path receives the quadratic feature.

| Votes | Informative | Random | Distant |
|---:|---:|---:|---:|
| 4 | 84.38% | 82.05% | 70.58% |
| 8 | 95.61% | 87.59% | 80.05% |
| 16 | 98.51% | 93.13% | 85.76% |
| 32 | 98.73% | 96.20% | 94.70% |

At 16 votes, informative selection gained 5.38 percentage points over random selection and 12.75 over distant selection on this synthetic problem. It exceeded 95% mean agreement at eight votes. Both controls remained below 95% at 16 votes.
