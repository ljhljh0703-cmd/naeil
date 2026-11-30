# 자동 업데이트: 깃허브 main 에 새 판이 있고 자동 검사가 모두 통과했으면 받아서 배포한다. 관리자 권한은 쓰지 않는다.
# 작업 스케줄러 naeil-update 가 10분마다 부른다 (deploy.ps1 이 처음 한 번 등록. 작가 승인 2026-11-30 「승인」)
#
# 하는 일 (한 단계라도 막히면 아무것도 바꾸지 않고 끝난다. 기록은 logs\update.log)
#   1) 받아 보기     git fetch. main 이 그대로면 조용히 끝남
#   2) 깨끗한지      저장소 폴더에 커밋하지 않은 고침이 있으면 건드리지 않고 끝남
#   3) 자동 검사     그 커밋의 check, e2e, windows 가 모두 통과(success)했을 때만. 아직 도는 중이면 다음 차례에
#   4) 앞으로 감기   git merge --ff-only (갈라졌으면 멈춤)
#   5) 꾸러미        npm ci
#   6) 배포          deploy.ps1 -Update: 빌드, 스모크 테스트, 배포 전 백업, 바꿔 끼우기, 다시 켜기 요청, 상태 확인.
#                    안 되면 이전 판으로 되돌림 (deploy.ps1 이 함)
param([switch]$DryRun)
. "$PSScriptRoot\common.ps1"

$Repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
Set-Location $Repo
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$UpdateLog = Join-Path $LogDir 'update.log'
function Log([string]$m) {
  $line = '{0} {1}' -f (Get-Date -Format 'yyyy-MM-ddTHH:mm:ss'), $m
  Add-Content -Path $UpdateLog -Value $line -Encoding UTF8
  Write-Host $line
}
$Required = @('check', 'e2e', 'windows')

Invoke-Quiet { git fetch --quiet origin main } | Out-Null
if ($LASTEXITCODE -ne 0) { Log '받아 보기 실패 (인터넷 또는 git). 다음 차례에 다시'; exit 0 }
$local = (Invoke-Quiet { git rev-parse HEAD }) | Select-Object -First 1
$remote = (Invoke-Quiet { git rev-parse origin/main }) | Select-Object -First 1
if (-not $remote -or $local -eq $remote) { exit 0 }

$dirty = Invoke-Quiet { git status --porcelain }
if ($dirty) { Log "저장소 폴더에 커밋하지 않은 고침이 있어 건드리지 않음 ($Repo)"; exit 1 }

$url = (Invoke-Quiet { git remote get-url origin }) | Select-Object -First 1
if ($url -notmatch 'github\.com[:/]([^/]+)/([^/.]+)') { Log "깃허브 주소가 아님: $url"; exit 1 }
$api = 'https://api.github.com/repos/{0}/{1}/commits/{2}/check-runs?per_page=100' -f $Matches[1], $Matches[2], $remote
try {
  $runs = (Invoke-RestMethod -Uri $api -Headers @{ 'User-Agent' = 'naeil-update'; 'Accept' = 'application/vnd.github+json' } -TimeoutSec 20).check_runs
} catch {
  Log "자동 검사 결과를 못 읽음: $($_.Exception.Message). 다음 차례에 다시"
  exit 0
}
foreach ($name in $Required) {
  $r = @($runs | Where-Object { $_.name -eq $name }) | Select-Object -First 1
  if (-not $r -or $r.status -ne 'completed') { exit 0 }
  if ($r.conclusion -ne 'success') { Log ("새 커밋 {0} 의 자동 검사 {1} 가 {2}. 배포하지 않음" -f $remote.Substring(0, 7), $name, $r.conclusion); exit 0 }
}

Log ("새 판 {0} (자동 검사 통과). 받아서 배포 시작" -f $remote.Substring(0, 7))
if ($DryRun) { Log '시험 실행이라 여기서 멈춤'; exit 0 }
Invoke-Quiet { git merge --ff-only --quiet origin/main } | Out-Null
if ($LASTEXITCODE -ne 0) { Log '앞으로 감기 실패 (저장소가 main 과 갈라짐). 손으로 확인 필요'; exit 1 }
& npm ci --no-audit --no-fund *> $null
if ($LASTEXITCODE -ne 0) { Log 'npm ci 실패. 지금 켜진 판은 그대로'; exit 1 }
& powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $PSScriptRoot 'deploy.ps1') -Update 2>&1 |
  Out-File -FilePath $UpdateLog -Append -Encoding UTF8
if ($LASTEXITCODE -ne 0) { Log '배포 실패. deploy.ps1 이 이전 판으로 되돌렸는지 위 기록 확인'; exit 1 }
Log ("배포 끝: {0}" -f $remote.Substring(0, 7))
