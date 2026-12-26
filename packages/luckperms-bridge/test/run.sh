#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Standard CI builds with Maven and JDK 25. A previously verified local classpath
# can instead be supplied for offline compilation.
if [[ -z "${BRIDGE_CLASSPATH:-}" ]]; then
    mvn -B -DskipTests package dependency:build-classpath -Dmdep.outputFile=target/classpath.txt
    BRIDGE_CLASSPATH="$(cat target/classpath.txt)"
else
    mkdir -p target/classes
    javac --release 25 -encoding UTF-8 -proc:none -cp "$BRIDGE_CLASSPATH" -d target/classes src/main/java/net/tonimpanel/permissions/*.java
    cp src/main/resources/*.yml target/classes/
    jar --create --file target/tonimpanel-luckperms-bridge-9.5.0.jar -C target/classes .
fi
mkdir -p target/test-classes
javac --release 25 -encoding UTF-8 -proc:none -cp "target/classes:$BRIDGE_CLASSPATH" -d target/test-classes test/BridgePolicyTest.java
java -cp "target/classes:target/test-classes:$BRIDGE_CLASSPATH" net.tonimpanel.permissions.BridgePolicyTest
