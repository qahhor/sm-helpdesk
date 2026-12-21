// Общая метка с compose.tmp.yaml. У каждого прогона остаётся своя сессия очистки Testcontainers.
export const temporaryDockerLabels = { 'hlpdsk.group': 'hlpdsk_tmp_grp', 'hlpdsk.project': 'smartup-hub', 'hlpdsk.environment': 'temp' } as const;
