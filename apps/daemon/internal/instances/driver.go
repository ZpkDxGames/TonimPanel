package instances

import (
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
	"tonimpanel/daemon/internal/contracts"
)

type Config struct {
	enabled                                                                      bool
	managementPort                                                               int
	secret                                                                       string
	cert                                                                         []byte
	ID, Name, Edition, Software, Version, Directory, JavaPath, JarFile, Exposure string
	MinRAMMB, MaxRAMMB, Port                                                     int
	ExtraArgs                                                                    []string
	AutoRestart                                                                  bool
	Device, Inode                                                                uint64
}

var jarName = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.jar$`)

func (c Config) validate() error {
	if c.Edition == "bedrock" {
		if c.Software != "bds" || !contracts.InstanceID.MatchString(c.ID) || strings.TrimSpace(c.Name) == "" || len(c.Name) > 100 || !bdsVersion.MatchString(c.Version) || c.JavaPath != "" || c.JarFile != "" || c.MinRAMMB != 0 || c.MaxRAMMB != 0 || len(c.ExtraArgs) != 0 || c.Port < 1024 || c.Port > 65534 || c.Exposure != "public" || c.enabled {
			return errors.New("invalid Bedrock configuration")
		}
		return nil
	}
	switch c.Software {
	case "velocity", "vanilla", "paper", "fabric", "neoforge":
	default:
		return errors.New("invalid Java profile")
	}
	if !contracts.InstanceID.MatchString(c.ID) || strings.TrimSpace(c.Name) == "" || len(c.Name) > 100 || c.Edition != "java" || c.MinRAMMB < 64 || c.MinRAMMB > c.MaxRAMMB || c.MaxRAMMB > 65536 || c.Port < 1024 || c.Port > 65535 || !jarName.MatchString(c.JarFile) || strings.Contains(c.JarFile, "..") || (c.Exposure != "private" && c.Exposure != "public") {
		return errors.New("invalid Java configuration")
	}
	for _, arg := range c.ExtraArgs {
		switch arg {
		case "-XX:+UseG1GC", "-XX:+ParallelRefProcEnabled", "-XX:+AlwaysPreTouch":
		default:
			return errors.New("unsupported JVM option")
		}
	}
	return nil
}

func openNoLinks(base int, path string, flags int) (*os.File, error) {
	fd, err := unix.Openat2(base, path, &unix.OpenHow{Flags: uint64(flags | unix.O_CLOEXEC), Resolve: unix.RESOLVE_NO_SYMLINKS | unix.RESOLVE_NO_MAGICLINKS})
	if err != nil {
		return nil, err
	}
	return os.NewFile(uintptr(fd), path), nil
}
func canonical(path string) bool {
	return filepath.IsAbs(path) && filepath.Clean(path) == path && path != "/"
}

type Layout struct {
	root *os.File
	path string
}

func OpenLayout(path string) (*Layout, error) {
	if !canonical(path) {
		return nil, errors.New("instances root must be an absolute canonical directory")
	}
	f, e := openNoLinks(unix.AT_FDCWD, path, unix.O_DIRECTORY|unix.O_RDONLY)
	if e != nil {
		return nil, e
	}
	i, e := f.Stat()
	if e != nil || i.Mode().Perm()&0077 != 0 || int(i.Sys().(*syscall.Stat_t).Uid) != os.Geteuid() {
		f.Close()
		return nil, errors.New("instances root requires service ownership and mode 0700")
	}
	return &Layout{f, path}, nil
}
func (l *Layout) Close() error { return l.root.Close() }
func (l *Layout) create(id string) (Config, error) {
	if !contracts.InstanceID.MatchString(id) {
		return Config{}, errors.New("invalid instance ID")
	}
	if err := unix.Mkdirat(int(l.root.Fd()), id, 0700); err != nil {
		return Config{}, err
	}
	dir, e := openNoLinks(int(l.root.Fd()), id, unix.O_RDONLY|unix.O_DIRECTORY)
	if e != nil {
		return Config{}, e
	}
	defer dir.Close()
	info, e := dir.Stat()
	if e != nil {
		return Config{}, e
	}
	st := info.Sys().(*syscall.Stat_t)
	return Config{Directory: filepath.Join(l.path, id), Device: uint64(st.Dev), Inode: st.Ino}, nil
}
func (l *Layout) directory(c Config) (*os.File, error) {
	if !contracts.InstanceID.MatchString(c.ID) || c.Directory != filepath.Join(l.path, c.ID) {
		return nil, errors.New("instance directory mismatch")
	}
	f, e := openNoLinks(int(l.root.Fd()), c.ID, unix.O_RDONLY|unix.O_DIRECTORY)
	if e != nil {
		return nil, e
	}
	i, e := f.Stat()
	if e == nil {
		st := i.Sys().(*syscall.Stat_t)
		if uint64(st.Dev) == c.Device && st.Ino == c.Inode && i.Mode().Perm()&0077 == 0 && int(st.Uid) == os.Geteuid() {
			return f, nil
		}
	}
	f.Close()
	return nil, errors.New("instance directory identity changed")
}

type Child interface {
	PID() int
	Input(string) error
	Signal(os.Signal) error
	Wait() error
}
type RuntimeDriver interface {
	Launch(context.Context, Config, *os.File, io.Writer, io.Writer) (Child, error)
}
type LocalProcessDriver struct {
	JavaPath        string
	Bedrock         *BedrockProfile
	BedrockRejected bool
}
type process struct {
	cmd   *exec.Cmd
	stdin *os.File
}

func (p *process) PID() int { return p.cmd.Process.Pid }
func (p *process) Input(s string) error {
	if err := p.stdin.SetWriteDeadline(time.Now().Add(time.Second)); err != nil {
		return err
	}
	_, err := io.WriteString(p.stdin, s+"\n")
	return err
}
func (p *process) Signal(s os.Signal) error { return p.cmd.Process.Signal(s) }
func (p *process) Wait() error              { err := p.cmd.Wait(); p.stdin.Close(); return err }

func (d LocalProcessDriver) executable(c Config) (*os.File, error) {
	path := d.JavaPath
	if os.Geteuid() == 0 || c.JavaPath != path || !canonical(path) || !strings.HasPrefix(path, "/usr/lib/jvm/") || !strings.HasSuffix(path, "/bin/java") {
		return nil, errors.New("unapproved Java executable or service user")
	}
	f, e := openNoLinks(unix.AT_FDCWD, path, unix.O_RDONLY)
	if e != nil {
		return nil, e
	}
	for current := path; ; current = filepath.Dir(current) {
		i, e := os.Lstat(current)
		if e != nil || i.Mode()&os.ModeSymlink != 0 || i.Mode().Perm()&0022 != 0 || int(i.Sys().(*syscall.Stat_t).Uid) == os.Geteuid() || (current == path && (!i.Mode().IsRegular() || i.Sys().(*syscall.Stat_t).Nlink != 1 || i.Mode().Perm()&0111 == 0)) {
			f.Close()
			return nil, errors.New("Java installation must be system-managed")
		}
		// A distinct read-only /usr mount cannot be renamed by its parent owner.
		if current == "/usr" {
			var fs unix.Statfs_t
			root, err := os.Stat("/")
			if err == nil && root.Sys().(*syscall.Stat_t).Dev != i.Sys().(*syscall.Stat_t).Dev && unix.Statfs(current, &fs) == nil && fs.Flags&unix.ST_RDONLY != 0 {
				break
			}
		}
		if current == "/" {
			break
		}
	}
	return f, nil
}
func (d LocalProcessDriver) Launch(ctx context.Context, c Config, dir *os.File, stdout, stderr io.Writer) (Child, error) {
	if err := c.validate(); err != nil {
		return nil, err
	}
	if c.Edition == "bedrock" {
		return d.launchBedrock(ctx, c, dir, stdout, stderr)
	}
	java, e := d.executable(c)
	if e != nil {
		return nil, e
	}
	defer java.Close()
	jar, e := openNoLinks(int(dir.Fd()), c.JarFile, unix.O_RDONLY|unix.O_NONBLOCK)
	if e != nil {
		return nil, e
	}
	defer jar.Close()
	i, e := jar.Stat()
	if e != nil || !i.Mode().IsRegular() || i.Sys().(*syscall.Stat_t).Nlink != 1 || i.Mode().Perm()&0022 != 0 {
		return nil, errors.New("jar must be a private regular file")
	}
	args := []string{fmt.Sprintf("-Xms%dM", c.MinRAMMB), fmt.Sprintf("-Xmx%dM", c.MaxRAMMB)}
	args = append(args, c.ExtraArgs...)
	args = append(args, "-jar", c.JarFile)
	if c.Software != "velocity" {
		args = append(args, "--nogui", "--port", fmt.Sprint(c.Port))
	}
	cmd := exec.CommandContext(ctx, "/proc/self/fd/3", args...)
	cmd.ExtraFiles = []*os.File{java}
	cmd.Env = []string{"LANG=C.UTF-8", "PATH=/usr/bin:/bin"}
	if c.enabled {
		cmd.Env = append(cmd.Env, "MINECRAFT_MANAGEMENT_TLS_KEYSTORE_PASSWORD="+password(c.secret))
	}
	return startProcess(cmd, dir, stdout, stderr)
}
func startProcess(cmd *exec.Cmd, dir *os.File, stdout, stderr io.Writer) (Child, error) {
	cmd.Cancel = func() error { return cmd.Process.Signal(syscall.SIGTERM) }
	cmd.SysProcAttr = &syscall.SysProcAttr{Pdeathsig: syscall.SIGTERM}

	cmd.Dir = fmt.Sprintf("/proc/self/fd/%d", dir.Fd())
	cmd.Stdout = stdout
	cmd.Stderr = stderr
	reader, writer, e := os.Pipe()
	if e != nil {
		return nil, e
	}
	defer reader.Close()
	cmd.Stdin = reader
	if e = cmd.Start(); e != nil {
		writer.Close()
		return nil, e
	}
	return &process{cmd, writer}, nil
}
