# Install a read-only GitHub action-map relay for the current Windows user.
# No admin elevation, no passwords, no firewall changes, no trading actions.
[CmdletBinding()]
param([string]$RuntimeRoot = (Join-Path (Split-Path -Parent (Split-Path -Parent $PSScriptRoot)) 'action_map_relay_runtime'),[int]$Port=8997)
$ErrorActionPreference='Stop'
$source=Split-Path -Parent $PSScriptRoot
$taskName='Incomesbook-ActionMap-Relay'
$user=[System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$py=(Get-Command pythonw.exe -ErrorAction Stop).Source
$gh=(Get-Command gh.exe -ErrorAction Stop).Source
if(Get-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue){throw 'Task already exists; inspect before changing.'}
if(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue){throw 'Port already in use.'}
$exists=Test-Path -LiteralPath $RuntimeRoot
$files=@('action-map.html','planner-api/action-map-live.js','planner-api/action-map-relay.py')
New-Item -ItemType Directory -Path (Join-Path $RuntimeRoot 'planner-api') -Force|Out-Null
foreach($relative in $files){
 $src=Join-Path $source $relative; $dst=Join-Path $RuntimeRoot $relative
 if($exists){if(!(Test-Path -LiteralPath $dst -PathType Leaf)){throw 'Existing runtime is incomplete'}}else{Copy-Item -LiteralPath $src -Destination $dst}
 if((Get-FileHash -LiteralPath $src).Hash -ne (Get-FileHash -LiteralPath $dst).Hash){throw 'Copy verification failed'}
}
$script=Join-Path $RuntimeRoot 'planner-api/action-map-relay.py'
$argument='"'+$script+'" --port '+$Port+' --interval 60 --gh "'+$gh+'"'
$action=New-ScheduledTaskAction -Execute $py -Argument $argument -WorkingDirectory $RuntimeRoot
$trigger=New-ScheduledTaskTrigger -AtLogOn -User $user
$principal=New-ScheduledTaskPrincipal -UserId $user -LogonType Interactive -RunLevel Limited
$settings=New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
$registered=$false
try {
 Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Description 'Read-only GitHub action map, loopback only, current user logon.'|Out-Null
 $registered=$true
 Start-ScheduledTask -TaskName $taskName
 $task=Get-ScheduledTask -TaskName $taskName
 $expectedSid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $actual=$task.Principal.UserId
 if($actual -match '^S-1-'){ $actualSid=$actual }else{ $actualSid=([System.Security.Principal.NTAccount]::new($actual)).Translate([System.Security.Principal.SecurityIdentifier]).Value }
 if($actualSid -ne $expectedSid){throw 'Unexpected task principal SID'}
 Write-Output "Registered $taskName; verify HTTP /api/health and scheduled-task restart."
} catch {
 if($registered){Stop-ScheduledTask -TaskName $taskName -ErrorAction SilentlyContinue;Unregister-ScheduledTask -TaskName $taskName -Confirm:$false}
 throw
}
