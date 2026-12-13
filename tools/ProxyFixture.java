// Loopback-only readiness and shutdown fixture. No Velocity implementation.
import java.io.*;
import java.net.*;
import java.nio.file.*;
public class ProxyFixture {
 public static void main(String[] args) throws Exception {
  if(args.length!=0 || !System.getProperty("java.class.path").equals("server.jar")) System.exit(7);
  String bind=Files.readAllLines(Path.of("velocity.toml")).get(0);
  if(!bind.startsWith("bind = \"127.0.0.1:")) System.exit(8);
  int port=Integer.parseInt(bind.split(":")[1].replace("\"",""));
  try(ServerSocket s=new ServerSocket(port,8,InetAddress.getByName("127.0.0.1"))){
   System.out.println("Done (fixture)!");
   if(!"end".equals(new BufferedReader(new InputStreamReader(System.in)).readLine()))System.exit(9);
   Files.writeString(Path.of("ended.txt"),"ok");
  }
 }
}
