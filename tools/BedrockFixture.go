// Stand-in for the process boundary only. No server binaries or game content.
package main

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"net"
	"os"
	"strings"
	"sync/atomic"
	"syscall"
)

func check(err error) {
	if err != nil {
		panic(err)
	}
}
func main() {
	// Simulate the interpreter argument and inherited executable FD on native hardware.
	// This exercises descriptor handling only, never real instruction translation.
	if len(os.Args) > 1 {
		if len(os.Args) != 2 || os.Args[1] != "/proc/self/fd/4" || os.Getenv("BOX64_LD_LIBRARY_PATH") == "" {
			panic("unexpected invocation")
		}
		check(syscall.Exec(os.Args[1], []string{"bedrock_server"}, os.Environ()))
	}
	props, err := os.ReadFile("server.properties")
	check(err)
	cfg := map[string]string{}
	for _, line := range strings.Split(string(props), "\n") {
		k, v, _ := strings.Cut(line, "=")
		cfg[k] = v
	}
	dir := "worlds/" + cfg["level-name"]
	check(os.MkdirAll(dir+"/db", 0700))
	check(os.WriteFile(dir+"/level.dat", []byte("test metadata"), 0600))
	check(os.WriteFile(dir+"/db/000001.ldb", []byte(cfg["server-port"]), 0600))
	c, err := net.ListenPacket("udp4", "127.0.0.1:"+cfg["server-port"])
	check(err)
	defer c.Close()
	v6, err := net.ListenPacket("udp6", "[::1]:"+cfg["server-portv6"])
	check(err)
	defer v6.Close()
	var mute atomic.Bool
	go func() {
		b := make([]byte, 1024)
		for {
			n, addr, e := c.ReadFrom(b)
			if e != nil {
				return
			}
			if n != 33 || b[0] != 1 || mute.Load() {
				continue
			}
			ad := "MCPE;Lab;900;1.26.60.1;3;" + cfg["max-players"] + ";123;Test;Survival;1;" + cfg["server-port"] + ";" + cfg["server-portv6"] + ";"
			out := make([]byte, 35)
			out[0] = 28
			copy(out[1:9], b[1:9])
			copy(out[17:33], b[9:25])
			binary.BigEndian.PutUint16(out[33:], uint16(len(ad)))
			c.WriteTo(append(out, ad...), addr)
		}
	}()
	scanner := bufio.NewScanner(os.Stdin)
	for scanner.Scan() {
		cmd := scanner.Text()
		fmt.Println("Received " + cmd + " at " + cfg["server-port"])
		switch cmd {
		case "stop":
			return
		case "mute":
			mute.Store(true)
		case "resume":
			mute.Store(false)
		case "crash":
			os.Exit(1)
		}
	}
}
